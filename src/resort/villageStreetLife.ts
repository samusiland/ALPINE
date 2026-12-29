import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { settings } from '../settings';
import { clockMinutes } from '../dayClock';
import { weatherAt } from '../weatherCycle';
import { addObstacle } from '../world/obstacles';
import { drawOnlyWhenSeen } from './drawDistance.ts';
import { glowsAtNight } from './nightLights.ts';
import { insidePolygon } from './osm.ts';
import { buildRiders } from './resortSkiers.ts';
import { peopleMaterial } from './people.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';
import type { Place } from './villageData.ts';
import type { StreetIndex } from './villageStreets.ts';

// --------------------------------------------------
// STREET LIFE IN THE VILLAGE
// What stands outside the real shops, bars and hotels (from the map) on
// the village's streets in winter:
//  - cafés, bars and restaurants: a row of small tables along the wall,
//    chairs with sheepskins on them, patio heaters (glowing after dark),
//    a chalkboard on the street, and people sitting out: some at lunch,
//    packed for après-ski, some in the evening, few in bad weather
//  - sports shops: a rack of skis by the door
//  - other shops: fir boughs in wooden planters either side of the door
//  - hotels: two little fir trees in tubs, hung with lights
// Each goes against the wall that faces the street, where there's room
// beside the road for it. The furniture is built once (a few shapes per
// part of the village); the sitting people only near you.
// --------------------------------------------------

const STREET_REACH = 30;        // metres from a place to the street it opens onto
const GROUP_CELL = 250;         // metres per group of furniture (one draw each)
const APART = 7;                // metres between two places' things
const PEOPLE_WITHIN = 220;      // metres: the sitting people are built this close
const PEOPLE_FORGET = 350;

const WOOD: RGB = [96, 66, 42];
const WOOD_DARK: RGB = [62, 42, 28];
const METAL: RGB = [36, 38, 40];
const STEEL: RGB = [150, 152, 156];
const FLEECE: RGB = [238, 232, 220];
const FIR: RGB = [30, 52, 34];
const SNOW: RGB = [244, 246, 252];
const SKI_COLOURS: RGB[] = [[200, 30, 25], [25, 70, 160], [235, 235, 230], [30, 30, 32], [240, 150, 20], [20, 120, 95], [230, 200, 40]];

type Kind = 'food' | 'sports' | 'shop' | 'hotel';

interface Front {
    kind: Kind;
    name: string;
    x: number; z: number;       // against the wall, on the ground
    y: number;
    heading: number;            // degrees: the way out from the wall to the street
    width: number;              // metres along the wall
    seats: { x: number; y: number; z: number; heading: number }[];     // (local)
    people: pc.Entity[];        // [some, full]
    level: number;              // shown: -1 none
}

export class VillageStreetLife {
    private readonly fronts: Front[] = [];
    private readonly root = new pc.Entity('Street life');
    private checkIn = 0;

    constructor(ground: ResortGround, streets: StreetIndex, places: Place[], middle: Point, keepClear: (x: number, z: number) => boolean) {
        app.root.addChild(this.root);
        const buildings = new BuildingLookup(ground);
        const groups = new Map<string, { solid: MeshBuilder; glow: MeshBuilder }>();
        const groupAt = (x: number, z: number) => {
            const key = `${Math.floor(x / GROUP_CELL)},${Math.floor(z / GROUP_CELL)}`;
            let g = groups.get(key);
            if (!g) groups.set(key, g = { solid: new MeshBuilder(), glow: new MeshBuilder() });
            return g;
        };
        const counts: Record<Kind, number> = { food: 0, sports: 0, shop: 0, hotel: 0 };
        for (const place of places) {
            const kind = kindOf(place);
            if (!kind) continue;
            if (Math.hypot(place.point[0] - middle[0], place.point[1] - middle[1]) > 2500) continue;
            const spot = findFront(place.point, streets, buildings, kind);
            if (!spot) continue;
            if (keepClear(spot.x, spot.z)) continue;
            if (this.fronts.some(f => Math.hypot(f.x - spot.x, f.z - spot.z) < APART)) continue;
            const front: Front = {
                kind, name: place.name, x: spot.x, z: spot.z, y: ground.drawnHeight(spot.x, spot.z),
                heading: spot.heading, width: 0, seats: [], people: [], level: -1
            };
            const random = seeded(place.name.length * 131 + Math.round(spot.x * 7 + spot.z * 3));
            const local = new MeshBuilder(), glow = new MeshBuilder();
            const solid: Point[] = [];
            buildFront(front, local, glow, solid, random);
            const matrix = frameOf(front);
            const g = groupAt(front.x, front.z);
            g.solid.append(local, matrix);
            if (glow.vertexCount) g.glow.append(glow, matrix);
            // (you walk round them)
            const p = new pc.Vec3();
            for (const [lx, lz] of solid) {
                matrix.transformPoint(p.set(lx, 0, lz), p);
                addObstacle(p.x, p.z, 0.45, kind === 'food' ? 'A TABLE' : kind === 'sports' ? 'A SKI RACK' : 'A PLANTER');
            }
            this.fronts.push(front);
            counts[kind]++;
        }

        const heaterGlow = new pc.StandardMaterial();
        heaterGlow.diffuse = new pc.Color(0.15, 0.08, 0.04);
        heaterGlow.diffuseVertexColor = true;
        heaterGlow.emissive = new pc.Color(1, 0.55, 0.22);
        heaterGlow.update();
        glowsAtNight(heaterGlow, 0.35, 2.4);
        for (const g of groups.values()) {
            // (a café's chairs and a ski rack are specks from further away)
            this.addMesh(g.solid, vertexColorMaterial, true, 'Street furniture', 400);
            this.addMesh(g.glow, heaterGlow, false, 'Heaters and lights', 800);
        }
        console.log(`ALPINE: street life: ${counts.food} café terraces, ${counts.sports} ski racks, ${counts.shop} shop planters, ${counts.hotel} hotel doors`);
    }

    private addMesh(m: MeshBuilder, material: pc.Material, shadows: boolean, name: string, within: number) {
        if (!m.vertexCount) return;
        const e = new pc.Entity(name);
        e.addComponent('render', {
            meshInstances: [new pc.MeshInstance(m.toMesh(app.graphicsDevice), material)],
            castShadows: shadows, receiveShadows: true
        });
        this.root.addChild(e);
        drawOnlyWhenSeen(e, within);
    }

    update(dt: number, camera: pc.Vec3) {
        this.checkIn -= dt;
        if (this.checkIn > 0) return;
        this.checkIn = 1;
        const want = this.wanted();
        for (const f of this.fronts) {
            if (!f.seats.length) continue;
            const d = Math.hypot(f.x - camera.x, f.z - camera.z);
            if (d > PEOPLE_FORGET && f.people.length) this.forget(f);
            if (d < PEOPLE_WITHIN && !f.people.length) this.seat(f);
            if (!f.people.length || want === f.level) continue;
            f.people.forEach((p, i) => { p.enabled = i === want; });
            f.level = want;
        }
    }

    // How busy the terraces are now: -1 empty, 0 some, 1 full
    private wanted(): number {
        if (settings.npcs <= 0) return -1;
        const h = clockMinutes() / 60;
        let crowd = 0;
        if (h >= 9 && h < 11.5) crowd = 0.2;                         // a coffee before the lifts
        else if (h >= 11.5 && h < 14) crowd = 0.5;                   // lunch
        else if (h >= 14 && h < 15.5) crowd = 0.3;
        else if (h >= 15.5 && h < 19) crowd = 1;                     // après-ski
        else if (h >= 19 && h < 23) crowd = 0.5;                     // a drink after dinner
        const weather = weatherAt();
        crowd *= weather === 'clear' ? 1 : weather === 'cloudy' ? 0.8 : weather === 'snowing' ? 0.35 : 0.1;
        if (crowd < 0.15) return -1;
        return crowd < 0.7 ? 0 : 1;
    }

    private seat(f: Front) {
        const matrix = frameOf(f);
        const random = seeded(f.name.length * 17 + Math.round(f.x));
        const order = f.seats.map(s => ({ s, k: random() })).sort((a, b) => a.k - b.k).map(p => p.s);
        [0.4, 0.85].forEach((share, level) => {
            const sat = order.slice(0, Math.max(1, Math.round(order.length * share)));
            const local = buildRiders(sat, true, level * 11 + f.name.length);      // (seated as in a cabin: no skis on)
            const m = new MeshBuilder();
            m.append(local, matrix);
            const e = new pc.Entity(`${f.name} people ${level}`);
            e.addComponent('render', {
                meshInstances: [new pc.MeshInstance(m.toMesh(app.graphicsDevice), peopleMaterial)],
                castShadows: true, receiveShadows: true
            });
            e.enabled = false;
            this.root.addChild(e);
            f.people.push(e);
        });
        f.level = -1;
    }

    private forget(f: Front) {
        for (const e of f.people) {
            e.render!.meshInstances.forEach(mi => mi.mesh?.destroy());
            e.destroy();
        }
        f.people = [];
        f.level = -1;
    }

    // For tests
    get all(): readonly Front[] {
        return this.fronts;
    }
}

// ---------- WHERE ----------

function kindOf(place: Place): Kind | null {
    if (place.kind === 'restaurant' || place.kind === 'cafe' || place.kind === 'bar') return 'food';
    if (place.kind === 'sports') return 'sports';
    if (place.kind === 'shop' || place.kind === 'bank' || place.kind === 'museum') return 'shop';
    if (place.kind === 'hotel') return 'hotel';
    return null;
}

// The buildings, found by where they are
class BuildingLookup {
    private readonly cells = new Map<string, Point[][]>();
    private static readonly CELL = 25;

    constructor(ground: ResortGround) {
        const C = BuildingLookup.CELL;
        for (const b of ground.resort.buildings) {
            const xs = b.outline.map(p => p[0]), zs = b.outline.map(p => p[1]);
            for (let cz = Math.floor(Math.min(...zs) / C); cz <= Math.floor(Math.max(...zs) / C); cz++) {
                for (let cx = Math.floor(Math.min(...xs) / C); cx <= Math.floor(Math.max(...xs) / C); cx++) {
                    const key = `${cx},${cz}`;
                    const list = this.cells.get(key);
                    if (list) list.push(b.outline); else this.cells.set(key, [b.outline]);
                }
            }
        }
    }

    inside(x: number, z: number): boolean {
        const C = BuildingLookup.CELL;
        const list = this.cells.get(`${Math.floor(x / C)},${Math.floor(z / C)}`);
        return !!list && list.some(outline => insidePolygon([x, z], outline));
    }
}

// The spot on the street side of the place's building: from the street's
// middle, walk towards the place until you reach its wall. There has to
// be room between the wall and the road (or it's a street with no cars).
function findFront(point: Point, streets: StreetIndex, buildings: BuildingLookup, kind: Kind) {
    const [px, pz] = point;
    const hit = streets.nearest(px, pz, STREET_REACH, s => s.kind !== 'steps' && s.kind !== 'footway');
    if (!hit) return null;
    // the point on the street's middle line, and the way from it to the place
    const nx = -hit.dirZ, nz = hit.dirX;
    const candidates: Point[] = [[px - nx * hit.distance, pz - nz * hit.distance], [px + nx * hit.distance, pz + nz * hit.distance]];
    const foot = candidates
        .map(c => ({ c, d: streets.nearest(c[0], c[1], 3)?.distance ?? 99 }))
        .sort((a, b) => a.d - b.d)[0].c;
    let ox = px - foot[0], oz = pz - foot[1];
    const length = Math.hypot(ox, oz);
    if (length < 0.5) return null;
    ox /= length; oz /= length;
    // walk to the wall
    let wall = -1;
    for (let d = 0; d < length + 12; d += 0.25) {
        if (buildings.inside(foot[0] + ox * d, foot[1] + oz * d)) { wall = d; break; }
    }
    if (wall < 0) return null;
    const road = hit.street.width / 2;
    const carFree = hit.street.kind === 'pedestrian' || hit.street.kind === 'living_street';
    const depth = kind === 'food' ? 1.5 : 0.8;          // (how far out from the wall its things reach)
    if (wall - depth < road + 0.2 && !(carFree && wall >= depth + 2.2)) return null;
    const back = wall - 0.1;                            // (just off the wall)
    return {
        x: foot[0] + ox * back, z: foot[1] + oz * back,
        heading: Math.atan2(-ox, -oz) * 180 / Math.PI
    };
}

// local: x along the wall, z out from it (to the street), y up from the ground
function frameOf(f: Front): pc.Mat4 {
    return new pc.Mat4().setTRS(new pc.Vec3(f.x, f.y, f.z), new pc.Quat().setFromEulerAngles(0, f.heading, 0), pc.Vec3.ONE);
}

// ---------- WHAT ----------

function buildFront(f: Front, m: MeshBuilder, glow: MeshBuilder, solid: Point[], random: () => number) {
    if (f.kind === 'food') {
        const tables = random() < 0.5 ? 2 : 3;
        const gap = 1.7;
        f.width = tables * gap;
        for (let k = 0; k < tables; k++) {
            const x = (k - (tables - 1) / 2) * gap;
            const z = 0.75;
            bistroTable(m, x, z);
            solid.push([x, z]);
            // a chair each side of it (along the wall), facing it
            for (const side of [-1, 1]) {
                const cx = x + side * 0.52;
                chair(m, cx, z, side > 0 ? -90 : 90, random() < 0.8);
                f.seats.push({ x: cx, y: 0.47, z, heading: side > 0 ? -90 : 90 });
            }
        }
        // heaters at both ends of the row, the chalkboard out by the road
        for (const side of [-1, 1]) heater(m, glow, side * (f.width / 2 + 0.25), 0.55);
        chalkboard(m, (random() < 0.5 ? -1 : 1) * (f.width / 2 + 1.0), 1.0);
        return;
    }
    if (f.kind === 'sports') {
        f.width = 2.4;
        skiRack(m, 0, 0.35, 5 + Math.floor(random() * 4), random);
        solid.push([-0.6, 0.4], [0.6, 0.4]);
        return;
    }
    if (f.kind === 'shop') {
        f.width = 2.6;
        for (const side of [-1, 1]) { planter(m, side * 1.4, 0.3, random); solid.push([side * 1.4, 0.3]); }
        if (random() < 0.4) bench(m, (random() < 0.5 ? -1 : 1) * 3.0, 0.35);
        return;
    }
    // hotel: two little firs in tubs by the door, hung with lights
    f.width = 2.8;
    for (const side of [-1, 1]) { litFir(m, glow, side * 1.5, 0.45, random); solid.push([side * 1.5, 0.45]); }
}

function bistroTable(m: MeshBuilder, x: number, z: number) {
    m.addLoft([
        { x, y: 0.0, z, w: 0.22, d: 0.22 },
        { x, y: 0.03, z, w: 0.22, d: 0.22 },
        { x, y: 0.04, z, w: 0.03, d: 0.03 }
    ], { sides: 10, steps: 1, color: () => METAL });
    m.addBeam([x, 0.03, z], [x, 0.72, z], 0.025, METAL, 6);
    // the top: dark wood, round
    m.addLoft([
        { x, y: 0.7, z, w: 0.03, d: 0.03 },
        { x, y: 0.71, z, w: 0.33, d: 0.33 },
        { x, y: 0.75, z, w: 0.33, d: 0.33 },
        { x, y: 0.755, z, w: 0.02, d: 0.02 }
    ], { sides: 14, steps: 1, color: () => WOOD_DARK });
    // a candle in a glass and a little menu
    m.addRoundedBox([x + 0.08, 0.8, z - 0.05], [0.07, 0.09, 0.07], 0.3, [210, 190, 150]);
    m.addRoundedBox([x - 0.1, 0.8, z + 0.06], [0.1, 0.1, 0.02], 0.2, [30, 30, 32]);
}

// A wooden chair turned `heading` degrees (0: facing +z), a sheepskin on it
function chair(m: MeshBuilder, x: number, z: number, heading: number, fleece: boolean) {
    const a = heading * Math.PI / 180;
    const fx = Math.sin(a), fz = Math.cos(a);           // (the way you face sitting on it)
    const sx = fz, sz = -fx;                            // (sideways)
    const at = (u: number, v: number, y: number): [number, number, number] => [x + sx * u + fx * v, y, z + sz * u + fz * v];
    for (const [u, v] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) {
        m.addBeam(at(u, v, 0), at(u, v, 0.45), 0.018, WOOD_DARK, 4);
    }
    m.addRoundedBox(at(0, 0, 0.46), [0.42, 0.04, 0.42], 0.2, WOOD);
    // the back: two uprights and a board (turned with the chair)
    for (const u of [-0.17, 0.17]) m.addBeam(at(u, -0.19, 0.45), at(u, -0.22, 0.9), 0.018, WOOD_DARK, 4);
    m.addBeam(at(-0.19, -0.215, 0.82), at(0.19, -0.215, 0.82), 0.05, WOOD, 4);
    if (fleece) {
        // the sheepskin over the seat and the back
        m.addEllipsoid(at(0, 0.0, 0.5), [0.22, 0.04, 0.22], { sides: 8, stacks: 4, color: FLEECE });
        m.addBeam(at(0, -0.17, 0.52), at(0, -0.22, 0.86), 0.09, FLEECE, 6);
    }
}

// A patio heater: a steel pole, a hood at the top, the glowing burner under it
function heater(m: MeshBuilder, glow: MeshBuilder, x: number, z: number) {
    m.addLoft([
        { x, y: 0, z, w: 0.25, d: 0.25 },
        { x, y: 0.06, z, w: 0.24, d: 0.24 },
        { x, y: 0.08, z, w: 0.05, d: 0.05 }
    ], { sides: 10, steps: 1, color: () => STEEL });
    m.addBeam([x, 0.05, z], [x, 2.1, z], 0.035, STEEL, 6);
    m.addLoft([
        { x, y: 2.15, z, w: 0.42, d: 0.42 },
        { x, y: 2.28, z, w: 0.3, d: 0.3 },
        { x, y: 2.34, z, w: 0.04, d: 0.04 }
    ], { sides: 12, steps: 1, color: () => STEEL, open: 'start' });
    m.addLoft([
        { x, y: 2.33, z, w: 0.04, d: 0.04 },
        { x, y: 2.27, z, w: 0.3, d: 0.3 },
        { x, y: 2.14, z, w: 0.42, d: 0.42 }
    ], { sides: 12, steps: 1, color: () => [70, 70, 72], open: 'end' });
    glow.addLoft([
        { x, y: 1.95, z, w: 0.06, d: 0.06 },
        { x, y: 1.98, z, w: 0.09, d: 0.09 },
        { x, y: 2.14, z, w: 0.09, d: 0.09 },
        { x, y: 2.16, z, w: 0.06, d: 0.06 }
    ], { sides: 10, steps: 1, color: () => [255, 140, 60] });
}

// A chalkboard on the street (an A-frame), the menu in chalk
function chalkboard(m: MeshBuilder, x: number, z: number) {
    for (const side of [-1, 1]) {
        const bottom = z + side * 0.28, top = z + side * 0.04;
        // two legs and the board between them
        for (const u of [-0.29, 0.29]) m.addBeam([x + u, 0, bottom], [x + u, 1.0, top], 0.022, WOOD, 4);
        const mid = (bottom + top) / 2;
        const tilt = Math.atan2(bottom - top, 1.0) * 180 / Math.PI;
        const board = new MeshBuilder();
        board.addRoundedBox([0, 0, 0], [0.54, 0.75, 0.02], 0.1, [34, 38, 36]);
        // chalk lines
        for (let k = 0; k < 6; k++) board.addRoundedBox([-0.04 + (k % 2) * 0.05, 0.27 - k * 0.1, side * 0.012], [k === 0 ? 0.34 : 0.26 + (k % 3) * 0.05, 0.022, 0.004], 0.2, [205, 205, 200]);
        const mat = new pc.Mat4().setTRS(new pc.Vec3(x, 0.56, mid), new pc.Quat().setFromEulerAngles(side * tilt, 0, 0), pc.Vec3.ONE);
        m.append(board, mat);
    }
}

// A wooden ski rack against the wall: skis in pairs leaning on its rail
function skiRack(m: MeshBuilder, x: number, z: number, pairs: number, random: () => number) {
    const half = 1.0;
    for (const u of [-half, half]) m.addRoundedBox([x + u, 0.55, z + 0.05], [0.08, 1.1, 0.08], 0.2, WOOD_DARK);
    m.addRoundedBox([x, 1.05, z + 0.05], [half * 2 + 0.1, 0.07, 0.07], 0.2, WOOD);
    m.addRoundedBox([x, 0.1, z + 0.35], [half * 2 + 0.1, 0.05, 0.12], 0.2, WOOD);
    for (let k = 0; k < pairs; k++) {
        const u = x - half + 0.15 + (k / Math.max(1, pairs - 1)) * (half * 2 - 0.3);
        const colour = SKI_COLOURS[Math.floor(random() * SKI_COLOURS.length)];
        for (const s of [-0.045, 0.045]) {
            m.addBeam([u + s, 0.08, z + 0.42], [u + s + (random() - 0.5) * 0.04, 1.68, z - 0.02], 0.032, colour, 4);
        }
        // their tips curve back a little: a lighter, short piece on top
        m.addBeam([u, 1.62, z], [u, 1.72, z - 0.06], 0.04, [230, 230, 228], 4);
    }
}

// A wooden trough with fir boughs (and a little snow on them)
function planter(m: MeshBuilder, x: number, z: number, random: () => number) {
    m.addRoundedBox([x, 0.22, z], [0.9, 0.44, 0.42], 0.1, WOOD);
    for (let k = 0; k < 5; k++) {
        const u = x - 0.32 + k * 0.16 + (random() - 0.5) * 0.05;
        m.addEllipsoid([u, 0.5, z + (random() - 0.5) * 0.1], [0.14, 0.11, 0.16], { sides: 7, stacks: 4, color: FIR });
    }
    m.addEllipsoid([x, 0.56, z], [0.36, 0.035, 0.15], { sides: 8, stacks: 3, color: SNOW });
}

// A bench by the wall: wooden slats on black iron
function bench(m: MeshBuilder, x: number, z: number) {
    for (const u of [-0.65, 0.65]) {
        m.addBeam([x + u, 0, z + 0.18], [x + u, 0.45, z + 0.18], 0.025, METAL, 4);
        m.addBeam([x + u, 0, z - 0.12], [x + u, 0.85, z - 0.2], 0.025, METAL, 4);
    }
    for (let k = 0; k < 3; k++) m.addRoundedBox([x, 0.46, z + 0.2 - k * 0.13], [1.5, 0.03, 0.1], 0.2, WOOD);
    for (let k = 0; k < 2; k++) m.addRoundedBox([x, 0.65 + k * 0.14, z - 0.17], [1.5, 0.09, 0.03], 0.2, WOOD);
    // snow on the seat
    m.addRoundedBox([x, 0.49, z + 0.07], [1.4, 0.03, 0.32], 0.4, SNOW);
}

// A small fir in a wooden tub, with warm lights in it
function litFir(m: MeshBuilder, glow: MeshBuilder, x: number, z: number, random: () => number) {
    m.addLoft([
        { x, y: 0, z, w: 0.26, d: 0.26 },
        { x, y: 0.42, z, w: 0.3, d: 0.3 },
        { x, y: 0.43, z, w: 0.05, d: 0.05 }
    ], { sides: 10, steps: 1, color: () => WOOD_DARK });
    m.addBeam([x, 0.4, z], [x, 0.6, z], 0.04, WOOD_DARK, 4);
    // three tiers of branches
    for (const [y0, r, h] of [[0.55, 0.42, 0.55], [0.9, 0.32, 0.5], [1.22, 0.2, 0.45]]) {
        m.addLoft([
            { x, y: y0, z, w: r, d: r },
            { x, y: y0 + h, z, w: 0.02, d: 0.02 }
        ], { sides: 9, steps: 1, color: () => FIR });
        m.addLoft([
            { x, y: y0 + h * 0.55, z, w: r * 0.5, d: r * 0.5 },
            { x, y: y0 + h * 0.62, z, w: 0.02, d: 0.02 }
        ], { sides: 9, steps: 1, color: () => SNOW });
    }
    for (let k = 0; k < 14; k++) {
        const t = random();
        const y = 0.6 + t * 1.0, r = (1 - t) * 0.38 + 0.04;
        const a = random() * Math.PI * 2;
        glow.addEllipsoid([x + Math.cos(a) * r, y, z + Math.sin(a) * r], [0.025, 0.025, 0.025], { sides: 4, stacks: 2, color: [255, 210, 140] });
    }
}

function seeded(seed: number) {
    let n = Math.abs(Math.round(seed)) % 2147483646 + 1;
    return () => { n = (n * 16807) % 2147483647; return (n - 1) / 2147483646; };
}
