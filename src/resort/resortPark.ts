import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { liftMaterial } from '../materials';
import { canvasTexture } from '../liftTextures';
import { setParkFeatures, type GroundFeature } from '../world/ground';
import { toLocal } from './geo.ts';
import type { Piste, Point } from './types.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// SNOWPARKS
// The resort's real snowparks, where OpenStreetMap has them
// (piste:type=snow_park): Zermatt's Gravity Park on the Theodul glacier
// below Trockener Steg, and Cervinia's Indianpark over the border.
// Each is a groomed area on the piste map (orange), and inside it the
// park crew's lines, laid out down its fall line:
//   JUMP LINE    table-top kickers, small to extra large
//   RAIL LINE    boxes and rails, each with a snow ramp onto it
//   SMALL LINE   little kickers and a box, to learn on
// The kickers are snow (built onto the ground's surface, so the physics
// launches you off their lips); the rails and boxes are slid like the
// classic park's (player.ts).
// --------------------------------------------------

interface ParkMap {
    slug: string;
    name: string;
    osm: number;                     // the OpenStreetMap way
    outline: [number, number][];     // lon, lat
}

// (© OpenStreetMap contributors)
const PARKS: ParkMap[] = [
    {
        slug: 'zermatt', name: 'Gravity Park', osm: 905178134,
        outline: [[7.7096209, 45.9551851], [7.7144856, 45.9606524], [7.7171361, 45.9621248], [7.7164596, 45.9605521], [7.7117243, 45.9550553]]
    },
    {
        slug: 'zermatt', name: 'Indianpark', osm: 690681463,
        outline: [[7.6650386, 45.9455064], [7.6641190, 45.9467751], [7.6666824, 45.9478806], [7.6697817, 45.9490855], [7.6704659, 45.9507512],
            [7.6705960, 45.9509935], [7.6706464, 45.9511390], [7.6712367, 45.9513461], [7.6719815, 45.9516009], [7.6720474, 45.9514239],
            [7.6720204, 45.9511977], [7.6719757, 45.9509469], [7.6717030, 45.9501004], [7.6714715, 45.9494888], [7.6713674, 45.9491201],
            [7.6713847, 45.9487557], [7.6713721, 45.9483214], [7.6712952, 45.9480671], [7.6712058, 45.9479336], [7.6709992, 45.9477806],
            [7.6708053, 45.9476522], [7.6704893, 45.9474085], [7.6697465, 45.9468910], [7.6691272, 45.9465762], [7.6687877, 45.9465268],
            [7.6682693, 45.9465630], [7.6672353, 45.9465259], [7.6661178, 45.9461855], [7.6655756, 45.9458433]]
    }
];

// The kickers: lip height, take-off length, table (gap) length, half width
interface KickerSize { name: string; height: number; takeoff: number; table: number; half: number }
// (take-off lengths for a lip about 30° steeper than the slope: the curve's
// end is 2 × height / length steep, tan 30° ≈ 0.58)
const KICKERS: Record<string, KickerSize> = {
    S: { name: 'SMALL KICKER', height: 1.1, takeoff: 3.8, table: 4, half: 3 },
    M: { name: 'MEDIUM KICKER', height: 1.7, takeoff: 5.9, table: 8, half: 3.5 },
    L: { name: 'LARGE KICKER', height: 2.4, takeoff: 8.3, table: 12, half: 4 },
    XL: { name: 'XL KICKER', height: 3.1, takeoff: 10.7, table: 16, half: 4.5 }
};
const DECK = 0.82;                  // the table is this much of the lip's height (a clean lip edge)
const LANDING = 4.2;                // landing length, per metre of table height
const SIDES = 1.6;                  // metres the sides slope down over (+ a share of the height)
const RAMP = 3.5;                   // metres of snow ramp onto a rail or box
const LANE_APART = 30;              // metres between two lines
const MARGIN = 12;                  // metres a line keeps from the park's edge
const GAP = 32;                     // metres between one feature and the next

type Item =
    | { kind: 'kicker'; size: KickerSize }
    | { kind: 'rail' | 'box'; name: string; length: number; width: number; profile: [number, number][] };

const kicker = (key: string): Item => ({ kind: 'kicker', size: KICKERS[key] });
const LINES: Item[][] = [
    // the jump line
    [kicker('S'), kicker('M'), kicker('L'), kicker('XL'), kicker('L')],
    // the rail line
    [
        { kind: 'box', name: 'FLAT BOX', length: 8, width: 0.5, profile: [[0, 0.45], [1, 0.45]] },
        { kind: 'rail', name: 'FLAT RAIL', length: 9, width: 0.06, profile: [[0, 0.6], [1, 0.6]] },
        { kind: 'box', name: 'DOWN BOX', length: 9, width: 0.5, profile: [[0, 0.8], [1, 0.35]] },
        { kind: 'rail', name: 'KINKED RAIL', length: 12, width: 0.06, profile: [[0, 0.85], [0.4, 0.85], [0.55, 0.5], [1, 0.45]] },
        { kind: 'box', name: 'WIDE BOX', length: 10, width: 0.8, profile: [[0, 0.5], [1, 0.5]] },
        { kind: 'rail', name: 'DOWN RAIL', length: 10, width: 0.06, profile: [[0, 0.95], [1, 0.45]] }
    ],
    // the small line
    [
        kicker('S'),
        { kind: 'box', name: 'BEGINNER BOX', length: 6, width: 0.6, profile: [[0, 0.3], [1, 0.3]] },
        kicker('S'),
        { kind: 'rail', name: 'LOW RAIL', length: 6, width: 0.06, profile: [[0, 0.35], [1, 0.35]] },
        kicker('M')
    ]
];

const LIP: RGB = [36, 84, 200];             // the blue dye parks spray on lips
const MARKER: RGB = [240, 110, 20];
const STEEL: RGB = [140, 146, 156];
const DARK: RGB = [44, 46, 52];
const BOX_TOP: RGB = [226, 228, 232];
const BOX_SIDES: RGB[] = [[230, 96, 22], [28, 92, 205], [24, 150, 90]];
const BURY = 0.35;

const smooth = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

// The parks as areas on the map, before the ground is built (so they're groomed)
export function addParkPistes(slug: string, origin: { lat: number; lon: number }, pistes: Piste[]) {
    for (const park of PARKS) {
        if (park.slug !== slug) continue;
        pistes.push({
            id: park.osm, name: park.name, ref: '', difficulty: 'park', area: true, groomed: true,
            points: park.outline.map(([lon, lat]) => toLocal(origin, lon, lat))
        });
    }
}

// A park, as the slopestyle contest needs it: its lines' extent (`down`
// metres along the fall line dx dz, `across` along px pz), and which of
// the kickers and rails/boxes are its own
export interface ParkCourse {
    name: string;
    top: { x: number; z: number };
    heading: number;
    dx: number; dz: number; px: number; pz: number;
    from: number; to: number;            // (down: the lines' top and bottom)
    middle: number; half: number;        // (across: the lines' middle, half their spread plus a margin)
    kickers: number[];                   // (indices into kickerSpots)
    features: number[];                  // (indices into features)
}

// A kicker placed on a line
interface PlacedKicker { size: KickerSize; ox: number; oz: number; dx: number; dz: number }

export class ResortParks {
    private readonly ground: ResortGround;
    readonly features: GroundFeature[] = [];
    private readonly kickers: PlacedKicker[] = [];
    readonly parks: ParkCourse[] = [];

    constructor(ground: ResortGround) {
        this.ground = ground;
        const resort = ground.resort;
        const b = new MeshBuilder(), snow = new MeshBuilder();
        for (const park of PARKS) {
            if (park.slug !== resort.slug) continue;
            const outline = park.outline.map(([lon, lat]) => toLocal(resort.origin, lon, lat));
            const k0 = this.kickers.length, f0 = this.features.length;
            this.layOut(park.name, outline);
            const course = this.parks[this.parks.length - 1];
            if (course && course.name === park.name) {
                for (let i = k0; i < this.kickers.length; i++) course.kickers.push(i);
                for (let i = f0; i < this.features.length; i++) course.features.push(i);
            }
        }
        if (!this.kickers.length && !this.features.length) return;
        for (const k of this.kickers) this.drawKicker(snow, b, k);
        this.features.forEach((f, i) => this.drawFeature(b, f, BOX_SIDES[i % BOX_SIDES.length]));
        setParkFeatures(this.features, (f, along) => this.top(f, along));

        const snowMaterial = new pc.StandardMaterial();
        snowMaterial.diffuse = new pc.Color(1, 1, 1);
        snowMaterial.diffuseVertexColor = true;
        snowMaterial.useMetalness = true;
        snowMaterial.metalness = 0;
        snowMaterial.gloss = 0.35;
        snowMaterial.update();
        const entity = new pc.Entity('Snowparks');
        entity.addComponent('render', {
            meshInstances: [
                new pc.MeshInstance(snow.toMesh(app.graphicsDevice), snowMaterial),
                new pc.MeshInstance(b.toMesh(app.graphicsDevice), liftMaterial)
            ],
            castShadows: true, receiveShadows: true
        });
        app.root.addChild(entity);
        for (const park of this.parks) this.banner(park.name, park.top.x, park.top.z, park.heading);
        console.log(`ALPINE: snowparks: ${this.parks.map(p => p.name).join(', ')} (${this.kickers.length} kickers, ${this.features.length} rails and boxes)`);
    }

    // ---------- LAYING OUT THE LINES ----------

    private layOut(name: string, outline: Point[]) {
        const g = this.ground;
        // the lines run along the park's length (as its crew lays them
        // out: a park is a long strip down the hill), the downhill way
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const [x, z] of outline) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
        const cells: Point[] = [];
        for (let z = minZ; z <= maxZ; z += 8) for (let x = minX; x <= maxX; x += 8) if (inside(outline, x, z)) cells.push([x, z]);
        const mx = cells.reduce((a, c) => a + c[0], 0) / cells.length, mz = cells.reduce((a, c) => a + c[1], 0) / cells.length;
        let sxx = 0, sxz = 0, szz = 0;
        for (const [x, z] of cells) { sxx += (x - mx) ** 2; sxz += (x - mx) * (z - mz); szz += (z - mz) ** 2; }
        const angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);                 // the longest way across it
        let dx = Math.cos(angle), dz = Math.sin(angle);
        if (g.baseHeight(mx + dx * 100, mz + dz * 100) > g.baseHeight(mx - dx * 100, mz - dz * 100)) { dx = -dx; dz = -dz; }
        const px = dz, pz = -dx;                    // across
        // each possible line across the park: where it runs inside, with room either side
        let cMin = Infinity, cMax = -Infinity, sMin = Infinity, sMax = -Infinity;
        for (const [x, z] of outline) {
            const c = x * px + z * pz, s = x * dx + z * dz;
            cMin = Math.min(cMin, c); cMax = Math.max(cMax, c); sMin = Math.min(sMin, s); sMax = Math.max(sMax, s);
        }
        const at = (c: number, s: number): [number, number] => [px * c + dx * s, pz * c + dz * s];
        const candidates: { c: number; from: number; to: number }[] = [];
        for (let c = cMin + MARGIN; c <= cMax - MARGIN; c += 3) {
            let best = { from: 0, to: 0 }, run: number | null = null;
            for (let s = sMin; s <= sMax + 2; s += 2) {
                const ok = s <= sMax && [-MARGIN, 0, MARGIN].every(o => { const [x, z] = at(c + o, s); return inside(outline, x, z); });
                if (ok && run === null) run = s;
                if (!ok && run !== null) { if (s - run > best.to - best.from) best = { from: run, to: s - 2 }; run = null; }
            }
            if (best.to - best.from > 60) candidates.push({ c, ...best });
        }
        candidates.sort((a, b) => (b.to - b.from) - (a.to - a.from));
        const lanes: typeof candidates = [];
        for (const cand of candidates) {
            if (lanes.length >= LINES.length) break;
            if (lanes.every(l => Math.abs(l.c - cand.c) >= LANE_APART)) lanes.push(cand);
        }
        // the longest line gets the jumps, the next the rails, then the small line
        lanes.forEach((lane, i) => {
            let s = lane.from + 20;
            for (const item of LINES[i]) {
                const length = item.kind === 'kicker'
                    ? item.size.takeoff + item.size.table + item.size.height * DECK * LANDING
                    : RAMP + item.length;
                if (s + length > lane.to - 10) break;
                const [x, z] = at(lane.c, s);
                if (item.kind === 'kicker') this.addKicker(item.size, x, z, dx, dz);
                else this.addFeature(item, x + dx * RAMP, z + dz * RAMP, dx, dz);
                s += length + GAP;
            }
        });
        // the park's sign: at the top of its middle line
        if (lanes.length) {
            const mid = lanes.reduce((a, l) => a + l.c, 0) / lanes.length;
            const top = Math.min(...lanes.map(l => l.from));
            const [x, z] = at(mid, top + 4);
            const cs = lanes.map(l => l.c);
            this.parks.push({
                name, top: { x, z }, heading: Math.atan2(dx, dz) * 180 / Math.PI,
                dx, dz, px, pz, from: top, to: Math.max(...lanes.map(l => l.to)),
                middle: (Math.min(...cs) + Math.max(...cs)) / 2, half: (Math.max(...cs) - Math.min(...cs)) / 2 + MARGIN,
                kickers: [], features: []
            });
        }
    }

    // ---------- KICKERS (snow) ----------

    // Where each kicker's lip is (for the jump zones: challenges.ts)
    get kickerSpots(): { name: string; x: number; z: number; dx: number; dz: number; half: number; table: number }[] {
        return this.kickers.map(k => ({
            name: k.size.name, x: k.ox + k.dx * k.size.takeoff, z: k.oz + k.dz * k.size.takeoff,
            dx: k.dx, dz: k.dz, half: k.size.half, table: k.size.table
        }));
    }

    private addKicker(size: KickerSize, ox: number, oz: number, dx: number, dz: number) {
        const k: PlacedKicker = { size, ox, oz, dx, dz };
        this.kickers.push(k);
        const length = size.takeoff + size.table + size.height * DECK * LANDING;
        const reach = Math.hypot(length, size.half + SIDES + size.height) + 1;
        // (the terrain drawn fine over just the kicker itself)
        const wide = size.half + SIDES + size.height * 0.8 + 1;
        const xs: number[] = [], zs: number[] = [];
        for (const s of [-2, length + 2]) for (const t of [-wide, wide]) { xs.push(ox + dx * s + dz * t); zs.push(oz + dz * s - dx * t); }
        this.ground.fineAreas.push({ minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) });
        this.ground.addSnow({
            minX: ox + dx * length / 2 - reach, maxX: ox + dx * length / 2 + reach,
            minZ: oz + dz * length / 2 - reach, maxZ: oz + dz * length / 2 + reach,
            height: (x, z) => {
                const h = kickerHeight(k, x, z);
                if (h === 0) return 0;
                // (level across: the crew builds up the low side and cuts the high side)
                const s = (x - k.ox) * k.dx + (z - k.oz) * k.dz;
                const t = (x - k.ox) * k.dz - (z - k.oz) * k.dx;
                const cx = k.ox + k.dx * s, cz = k.oz + k.dz * s;
                const level = 1 - smooth((Math.abs(t) - size.half) / (SIDES + size.height * 0.8));
                return h + (this.ground.landHeight(cx, cz) - this.ground.landHeight(x, z)) * level * Math.min(1, h / (size.height * 0.25));
            }
        });
    }

    // The kicker itself is the terrain's snow (drawn fine over it, see
    // resortTerrain.ts); here the blue dye line parks spray along the
    // lip (just under its edge, a hair above the snow) and the orange
    // poles either side of it
    private drawKicker(snow: MeshBuilder, b: MeshBuilder, k: PlacedKicker) {
        const g = this.ground, size = k.size;
        const px = k.dz, pz = -k.dx;
        const across = Math.ceil(size.half * 2 / 0.4);
        snow.addSurface(2, across, (r, c) => {
            const s = size.takeoff - 0.45 + r / 2 * 0.4, t = -size.half + c / across * size.half * 2;
            const x = k.ox + k.dx * s + px * t, z = k.oz + k.dz * s + pz * t;
            return [x, g.surfaceHeight(x, z) + 0.02, z];
        }, { facing: [0, 1, 0], color: () => LIP });
        for (const side of [-1, 1]) {
            const t = side * (size.half + 0.8);
            const x = k.ox + k.dx * size.takeoff + px * t, z = k.oz + k.dz * size.takeoff + pz * t;
            const y = g.surfaceHeight(x, z);
            b.addBeam([x, y - 0.2, z], [x, y + 1.5, z], 0.03, MARKER, 6);
        }
    }

    // ---------- RAILS AND BOXES ----------

    private addFeature(item: Extract<Item, { kind: 'rail' | 'box' }>, ox: number, oz: number, dx: number, dz: number) {
        const feature: GroundFeature = {
            kind: item.kind, x: 0, z: 0, length: item.length, width: item.width,
            height: item.profile[0][1], profile: item.profile, name: item.name,
            centerX: () => 0,
            frame: { ox, oz, dirX: dx, dirZ: dz }
        };
        this.features.push(feature);
        // the snow ramp up to it
        const start = item.profile[0][1], half = Math.max(0.6, item.width / 2 + 0.5);
        const px = dz, pz = -dx;
        this.ground.addSnow({
            fine: true,
            minX: ox - RAMP - 4, maxX: ox + RAMP + 4, minZ: oz - RAMP - 4, maxZ: oz + RAMP + 4,
            height: (x, z) => {
                const s = (x - ox) * dx + (z - oz) * dz;
                if (s >= 0 || s < -RAMP) return 0;
                const t = Math.abs((x - ox) * px + (z - oz) * pz);
                return start * smooth((s + RAMP) / RAMP) * (1 - smooth((t - half) / 1.2));
            }
        });
    }

    // How high a rail or box's top is, `along` metres along it
    private top(feature: GroundFeature, along: number): number {
        const a = Math.max(along, feature.z + 0.01);
        const f = feature.frame!;
        const x = f.ox + f.dirX * a, z = f.oz + f.dirZ * a;
        return this.ground.surfaceHeight(x, z) + profileAt(feature, a);
    }

    private drawFeature(b: MeshBuilder, feature: GroundFeature, sideColor: RGB) {
        const f = feature.frame!;
        const count = Math.max(2, Math.ceil(feature.length) + 1);
        const at = (a: number, across = 0): [number, number] => [f.ox + f.dirX * a + f.dirZ * across, f.oz + f.dirZ * a - f.dirX * across];
        const alongs: number[] = [];
        for (let i = 0; i < count; i++) alongs.push(feature.length * i / (count - 1));
        if (feature.kind === 'rail') {
            const radius = 0.05;
            const path: Vec3Tuple[] = alongs.map(a => { const [x, z] = at(a); return [x, this.top(feature, a) - radius, z]; });
            b.addTube(path, radius, 12, STEEL);
            for (const end of [path[0], path[path.length - 1]]) b.addEllipsoid(end, [radius, radius, radius], { sides: 12, stacks: 6, color: STEEL });
            const legs = Math.max(2, Math.round(feature.length / 3) + 1);
            for (let i = 0; i < legs; i++) {
                const a = 0.4 + (feature.length - 0.8) * i / (legs - 1);
                const [x, z] = at(a);
                const top = this.top(feature, a) - radius;
                b.addBeam([x, top, z], [x, this.ground.surfaceHeight(x, z) - BURY, z], 0.035, DARK);
                b.addRoundedBox([x, top - 0.06, z], [0.1, 0.05, 0.14], 0.3, DARK);
            }
            return;
        }
        // a box: white top, coloured sides, steel edges
        const half = feature.width / 2, bevel = 0.03;
        const rows = alongs.map(a => {
            const [x, z] = at(a);
            return { a, top: this.top(feature, a), bottom: this.ground.surfaceHeight(x, z) - BURY };
        });
        const profile = (top: number, bottom: number): [number, number][] => [
            [-half, top - bevel], [-half + bevel, top], [half - bevel, top], [half, top - bevel], [half, bottom], [-half, bottom]
        ];
        const all = [{ ...rows[0], cap: true }, ...rows.map(r => ({ ...r, cap: false })), { ...rows[rows.length - 1], cap: true }];
        b.addSurface(all.length - 1, 6, (r, c) => {
            const row = all[r];
            if (row.cap) { const [x, z] = at(row.a); return [x, (row.top + row.bottom) / 2, z]; }
            const [across, y] = profile(row.top, row.bottom)[c % 6];
            const [x, z] = at(row.a, across);
            return [x, y, z];
        }, { wrap: true, color: (_r, c) => (c % 6 === 1 || c % 6 === 2 ? BOX_TOP : sideColor) });
        for (const side of [-1, 1]) {
            b.addTube(rows.map(r => { const [x, z] = at(r.a, side * (half - 0.01)); return [x, r.top - 0.015, z] as Vec3Tuple; }), 0.02, 6, DARK);
        }
    }

    // ---------- THE PARK'S SIGN ----------
    // A banner over the way in at the top, on two posts
    private banner(name: string, x: number, z: number, heading: number) {
        const g = this.ground;
        const r = heading * Math.PI / 180, px = Math.cos(r), pz = -Math.sin(r);
        const b = new MeshBuilder();
        for (const side of [-1, 1]) {
            const sx = x + px * side * 6, sz = z + pz * side * 6;
            const y = g.surfaceHeight(sx, sz);
            b.addBeam([sx, y - 0.3, sz], [sx, y + 4.4, sz], 0.08, DARK, 8);
        }
        const entity = new pc.Entity(`${name} posts`);
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), liftMaterial)], castShadows: true });
        app.root.addChild(entity);
        const canvas = document.createElement('canvas');
        canvas.width = 1024; canvas.height = 160;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#141414';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#f28a1e';
        ctx.fillRect(0, canvas.height - 18, canvas.width, 18);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 92px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(name.toUpperCase(), canvas.width / 2, canvas.height / 2 - 6);
        const material = new pc.StandardMaterial();
        material.diffuseMap = canvasTexture(canvas, `${name} banner`, true);
        material.emissiveMap = material.diffuseMap;
        material.emissive = new pc.Color(0.3, 0.3, 0.3);
        material.cull = pc.CULLFACE_NONE;
        material.update();
        const sign = new pc.Entity(`${name} banner`);
        sign.addComponent('render', { type: 'plane', castShadows: true });
        sign.render!.meshInstances[0].material = material;
        sign.setPosition(x, g.surfaceHeight(x, z) + 3.6, z);
        // (a plane lies flat: stood up across the way in, readable coming down)
        sign.setEulerAngles(90, heading + 180, 0);
        sign.setLocalScale(12, 1, 1.9);
        app.root.addChild(sign);
    }
}

// How high a kicker's snow is at a point (0 outside it)
function kickerHeight(k: PlacedKicker, x: number, z: number): number {
    const size = k.size;
    const s = (x - k.ox) * k.dx + (z - k.oz) * k.dz;
    const deck = size.height * DECK, landing = deck * LANDING;
    const length = size.takeoff + size.table + landing;
    if (s <= 0 || s >= length) return 0;
    const t = Math.abs((x - k.ox) * k.dz - (z - k.oz) * k.dx);
    const sides = SIDES + size.height * 0.8;
    if (t >= size.half + sides) return 0;
    let h: number;
    if (s <= size.takeoff) {
        const u = s / size.takeoff;
        h = size.height * u * u;                                  // the curved take-off
    } else if (s <= size.takeoff + 0.7) {
        h = size.height + (deck - size.height) * (s - size.takeoff) / 0.7;    // the lip's edge
    } else if (s <= size.takeoff + size.table) {
        h = deck;                                                 // the table
    } else {
        h = deck * (1 - smooth((s - size.takeoff - size.table) / landing));  // the knuckle and landing
    }
    return h * (1 - smooth((t - size.half) / sides));
}

// A rail or box's height above the snow, `along` metres along it
function profileAt(feature: GroundFeature, along: number): number {
    const profile = feature.profile;
    if (!profile) return feature.height;
    const t = Math.min(1, Math.max(0, (along - feature.z) / feature.length));
    for (let i = 1; i < profile.length; i++) {
        const [t1, h1] = profile[i];
        if (t <= t1) {
            const [t0, h0] = profile[i - 1];
            return h0 + (h1 - h0) * (t1 > t0 ? (t - t0) / (t1 - t0) : 0);
        }
    }
    return profile[profile.length - 1][1];
}

function inside(polygon: Point[], x: number, z: number): boolean {
    let yes = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, zi] = polygon[i], [xj, zj] = polygon[j];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) yes = !yes;
    }
    return yes;
}
