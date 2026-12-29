import * as pc from 'playcanvas';
import { app } from '../engine';
import { drawOnlyWhenSeen } from './drawDistance.ts';
import { glowsAtNight } from './nightLights.ts';
import { addObstacle } from '../world/obstacles';
import { applyMountainLight } from './terrainMaterial.ts';
import { insidePolygon } from './osm.ts';
import { HOME_CUT_CHUNK } from './homeInterior.ts';
import { addHouse } from './houseWalls.ts';
import {
    createRailingTexture, createSignAtlas, FACADE_BAYS, MAX_SIGNS, WINDOW_LAYOUTS,
    type FacadeStyle, type FacadeTextures, type SignAtlas, type SignLook
} from './villageTextures.ts';
import { WindowDetails } from './windowDetails.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { Building, Point } from './types.ts';
import type { Place } from './villageData.ts';
import type { StreetIndex } from './villageStreets.ts';

// --------------------------------------------------
// THE VILLAGE
// Every building on the map (Zermatt has thousands) gets walls that
// follow its real outline and a snowy pitched roof. Not all the same:
// each one gets a style, like the real Zermatt (from photos and the
// village's own building rules, which say roofs of stone slabs at 20-24°,
// a third of each wall in wood, portrait windows, wooden balconies...):
//
//   old chalet   stone ground floor, dark sun-burnt larch logs above,
//                small white-framed windows, a balcony on the valley end
//   chalet       newer: lighter larch boards, big windows, balconies
//   hotel        cream render with larch shutters, often a wooden top
//                floor, balconies along the long sides, its name on it
//   grand hotel  the big old hotels: plain render, a flatter roof
//   stadel       the old barns: black logs on stilts, with flat stone
//                discs on top of the posts to keep the mice out
//   mountain     restaurants and huts up the mountain: stone and
//                wood, a flatter roof and a sun terrace
//   church       white, with a tower and a spire
//
// Shops, restaurants and bars from the map get a shop front with lit
// windows on the street side and a sign with their real name.
// The map rarely says how tall a building is, so it's guessed from the
// size of its footprint. Buildings are grouped into squares (so the ones
// out of view are skipped) and you can't ski through them.
// --------------------------------------------------

const CELL = 500;               // metres per group of buildings
const STOREY = 2.9;             // metres per floor
const DECK = 0.14;              // roof boards + stone slabs
const SNOW_ON_ROOF = 0.32;

type RGB = [number, number, number];
type Style = 'old' | 'chalet' | 'hotel' | 'grand' | 'stadel' | 'mountain' | 'church';

const SNOW: RGB = [0.97, 0.98, 1];
const SLATE: RGB = [0.42, 0.43, 0.42];          // the stone slabs' edges
const RAFTERS: RGB = [0.2, 0.14, 0.1];
const SOFFIT: RGB = [0.46, 0.33, 0.22];         // the boards under the eaves, between the rafters
const DARK_WOOD: RGB = [0.24, 0.16, 0.11];
const STONE_DISC: RGB = [0.5, 0.49, 0.46];
const METAL_ROOF: RGB = [0.36, 0.38, 0.4];
const WHITE_WALL: RGB = [1, 1, 1];

type MaterialKey = FacadeStyle | 'plain' | 'railing' | 'sign' | 'ice';

class VillageMesh {
    positions: number[] = [];
    normals: number[] = [];
    uvs: number[] = [];
    colors: number[] = [];
    indices: number[] = [];

    // A flat face with 3 or 4 corners. If `outward` is given the face is
    // turned to point that way (whatever order the corners came in).
    // (called some 200,000 times while the village is built: plain sums)
    face(corners: number[][], uv: number[][] | null, color: RGB, outward?: number[]) {
        const [a, b, c] = corners;
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - vy * uz, ny = uz * vx - vz * ux, nz = ux * vy - vx * uy;
        const length2 = nx * nx + ny * ny + nz * nz;
        if (length2 < 1e-12) return;
        const flip = !!outward && nx * outward[0] + ny * outward[1] + nz * outward[2] < 0;
        const k = (flip ? -1 : 1) / Math.sqrt(length2);
        nx *= k; ny *= k; nz *= k;
        const first = this.positions.length / 3, count = corners.length;
        const red = Math.min(255, color[0] * 255), green = Math.min(255, color[1] * 255), blue = Math.min(255, color[2] * 255);
        for (let i = 0; i < count; i++) {
            const j = flip ? count - 1 - i : i, p = corners[j];
            this.positions.push(p[0], p[1], p[2]);
            this.normals.push(nx, ny, nz);
            if (uv) this.uvs.push(uv[j][0], uv[j][1]); else this.uvs.push(0.5, 0.5);
            this.colors.push(red, green, blue, 255);
        }
        if (count === 4) this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
        else this.indices.push(first, first + 1, first + 2);
    }

    // (`tangents`: for a material with relief, which needs to know which
    // way along the wall its picture runs)
    toMesh(tangents = false): pc.Mesh {
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(this.positions);
        mesh.setNormals(this.normals);
        mesh.setUvs(0, this.uvs);
        if (tangents) mesh.setVertexStream(pc.SEMANTIC_TANGENT, pc.calculateTangents(this.positions, this.normals, this.uvs, this.indices), 4);
        mesh.setColors32(this.colors);
        mesh.setIndices(this.indices);
        mesh.update();
        return mesh;
    }
}

// A box turned to line up with a building: centre, its long axis (ux,
// uz), half-sizes along that axis / up / across
function box(mesh: VillageMesh, cx: number, cy: number, cz: number, ux: number, uz: number,
    hu: number, hy: number, hv: number, color: RGB, skipBottom = true) {
    const vx = -uz, vz = ux;
    const p = (a: number, b: number, c: number) => [cx + ux * a * hu + vx * c * hv, cy + b * hy, cz + uz * a * hu + vz * c * hv];
    const faces: [number[][], number[]][] = [
        [[p(1, -1, -1), p(1, -1, 1), p(1, 1, 1), p(1, 1, -1)], [ux, 0, uz]],
        [[p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], [-ux, 0, -uz]],
        [[p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], [vx, 0, vz]],
        [[p(-1, -1, -1), p(1, -1, -1), p(1, 1, -1), p(-1, 1, -1)], [-vx, 0, -vz]],
        [[p(-1, 1, -1), p(1, 1, -1), p(1, 1, 1), p(-1, 1, 1)], [0, 1, 0]]
    ];
    if (!skipBottom) faces.push([[p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], [0, -1, 0]]);
    for (const [corners, out] of faces) mesh.face(corners, null, color, out);
}

// Same picture every time for the same building
function hashRandom(x: number, z: number) {
    let s = (Math.imul(Math.round(x * 10), 73856093) ^ Math.imul(Math.round(z * 10), 19349663)) >>> 0;
    return () => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

interface Plan {
    building: Building;
    outline: Point[];
    centre: Point;
    size: number;
    style: Style;
    place?: Place;
    sign?: number;              // row in the sign atlas
}

const SHOP_KINDS = new Set(['shop', 'sports', 'restaurant', 'cafe', 'bar', 'bank', 'museum']);

// Each building's wall top (metres above the sea), by its outline: for
// things hung under its eaves (homeOutside.ts)
const wallTops = new WeakMap<object, number>();
export function wallTopOf(outline: object): number | undefined {
    return wallTops.get(outline);
}

export function createVillage(ground: ResortGround, macro: MacroMaps, textures: FacadeTextures, keepClear: ((x: number, z: number) => boolean) | undefined,
    streets: StreetIndex, places: Place[]) {
    // ---------- 1. WHAT EACH BUILDING IS ----------
    const plans: Plan[] = [];
    const byCell = new Map<string, Plan[]>();
    let cleared = 0;
    for (const building of ground.resort.buildings) {
        let outline = building.outline.slice();
        const [fx, fz] = outline[0], [lx, lz] = outline[outline.length - 1];
        if (fx === lx && fz === lz) outline.pop();
        if (outline.length < 3) continue;
        const area = signedArea(outline);
        if (Math.abs(area) < 12 || building.kind === 'roof') continue;      // sheds' roofs, canopies
        // walls face outwards (with z pointing south, a positive area means
        // the outline runs the way that would turn them inwards)
        if (area > 0) outline = outline.reverse();
        const centre = centroid(outline);
        // a lift station's own hall (the lifts build their own stations)
        if (keepClear && (keepClear(centre[0], centre[1]) || outline.some(([x, z]) => keepClear(x, z)))) {
            cleared++;
            continue;
        }
        const plan: Plan = { building, outline, centre, size: Math.abs(area), style: 'chalet' };
        plans.push(plan);
        const key = `${Math.floor(centre[0] / 50)},${Math.floor(centre[1] / 50)}`;
        const list = byCell.get(key);
        if (list) list.push(plan); else byCell.set(key, [plan]);
    }

    // Which building each shop, restaurant or hotel is in (or right by)
    for (const place of places) {
        const [x, z] = place.point;
        let best: Plan | null = null, bestD = 7;
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
            for (const plan of byCell.get(`${Math.floor(x / 50) + dx},${Math.floor(z / 50) + dz}`) ?? []) {
                const d = insidePolygon(place.point, plan.outline) ? 0 : distanceToOutline(x, z, plan.outline);
                if (d < bestD) { bestD = d; best = plan; }
            }
        }
        // (a shop beats a hotel: the shop is on the ground floor of it)
        if (best && (!best.place || (best.place.kind === 'hotel' && place.kind !== 'hotel'))) best.place = place;
    }

    for (const plan of plans) plan.style = chooseStyle(plan, ground);

    // The signs: the places nearest the middle of the village first (the
    // picture with all the names has room for MAX_SIGNS)
    const middle = villageMiddle(plans);
    const signed = plans.filter(p => p.place && p.style !== 'church')
        .sort((a, b) => Math.hypot(a.centre[0] - middle[0], a.centre[1] - middle[1]) - Math.hypot(b.centre[0] - middle[0], b.centre[1] - middle[1]))
        .slice(0, MAX_SIGNS);
    const signs = createSignAtlas(signed.map(p => ({ text: p.place!.name, look: signLook(p.place!) })));
    signed.forEach((p, i) => p.sign = i);

    // ---------- 2. MATERIALS ----------
    const materials = new Map<MaterialKey, pc.StandardMaterial>();
    const make = (key: MaterialKey, setup: (m: pc.StandardMaterial) => void) => {
        const m = new pc.StandardMaterial();
        m.useMetalness = true;
        m.metalness = 0;
        m.gloss = 0.22;
        m.diffuseVertexColor = true;
        setup(m);
        applyMountainLight(m, macro);
        // (inside your home its own walls aren't drawn: homeInterior.ts)
        m.getShaderChunks(pc.SHADERLANGUAGE_GLSL).set('alphaTestPS', HOME_CUT_CHUNK);
        if (!m.alphaTest) m.alphaTest = 0.001;
        m.update();
        materials.set(key, m);
    };
    for (const style of Object.keys(textures.diffuse) as FacadeStyle[]) {
        make(style, m => {
            m.diffuseMap = textures.diffuse[style];
            // relief (stones, logs, set-back windows) and shine (glass
            // reflects the sky, walls stay matte)
            m.normalMap = textures.normal[style];
            m.bumpiness = 1;
            m.glossMap = textures.gloss[style];
            m.glossMapChannel = 'r';
            m.gloss = 1;
            if (style === 'shop') {
                m.emissiveMap = textures.glow;
                m.emissive = new pc.Color(1, 1, 1);
                glowsAtNight(m, 0.55, 1.5);
            } else if (style !== 'barn' && style !== 'church') {
                // windows lit from inside after dark (nightLights.ts)
                m.emissiveMap = textures.lit[style];
                m.emissive = new pc.Color(1, 1, 1);
                glowsAtNight(m, 0, 1.3);
            }
        });
    }
    make('plain', m => { m.gloss = 0.3; });
    make('ice', m => { m.gloss = 0.85; m.cull = pc.CULLFACE_NONE; });
    make('railing', m => {
        m.diffuseMap = createRailingTexture();
        m.opacityMap = m.diffuseMap;
        m.opacityMapChannel = 'a';
        m.alphaTest = 0.5;
        m.cull = pc.CULLFACE_NONE;
    });
    make('sign', m => {
        m.diffuseMap = signs.texture;
        m.emissiveMap = signs.glow;
        m.emissive = new pc.Color(1, 1, 1);
        glowsAtNight(m, 0.6, 1.2);
        m.gloss = 0.35;
    });

    // ---------- 3. BUILD ----------
    const cells = new Map<string, Map<MaterialKey, VillageMesh>>();
    const meshFor = (plan: Plan) => {
        const key = `${Math.floor(plan.centre[0] / CELL)},${Math.floor(plan.centre[1] / CELL)}`;
        let cell = cells.get(key);
        if (!cell) cells.set(key, cell = new Map());
        return (material: MaterialKey) => {
            let mesh = cell!.get(material);
            if (!mesh) cell!.set(material, mesh = new VillageMesh());
            return mesh;
        };
    };
    const counts: Record<string, number> = {};
    // (the windows' frames, sills and shutters in 3D, near the camera)
    const windows = new WindowDetails(materials.get('plain')!);
    for (const plan of plans) {
        if (addBuilding(meshFor(plan), plan, ground, streets, signs, windows)) counts[plan.style] = (counts[plan.style] ?? 0) + 1;
    }

    const root = new pc.Entity('Village');
    app.root.addChild(root);
    for (const cell of cells.values()) {
        for (const [key, mesh] of cell) {
            if (!mesh.indices.length) continue;
            const entity = new pc.Entity('Village square');
            entity.addComponent('render', {
                meshInstances: [new pc.MeshInstance(mesh.toMesh(!!materials.get(key)!.normalMap), materials.get(key)!)],
                castShadows: key !== 'sign' && key !== 'ice',
                receiveShadows: true
            });
            root.addChild(entity);
            // (railings and signs: less than a pixel from further than this)
            drawOnlyWhenSeen(entity, key === 'railing' || key === 'sign' ? 900 : undefined);
        }
    }
    console.log(`ALPINE: ${plans.length} buildings (${cleared} left out at lift stations), ${signed.length} signs: ` +
        Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ') + `; ${windows.count} windows built in 3D near you`);
    // (the biggest church: its bells ring the hours, worldSounds.ts)
    const church = plans.filter(p => p.style === 'church').sort((a, b) => b.size - a.size)[0];
    return { middle, church: church ? { x: church.centre[0], z: church.centre[1] } : null, windows };
}

// ---------- STYLES ----------

function chooseStyle(plan: Plan, ground: ResortGround): Style {
    const kind = plan.building.kind;
    const random = hashRandom(plan.centre[0], plan.centre[1]);
    const altitude = ground.landHeight(plan.centre[0], plan.centre[1]);
    if (kind === 'church' || kind === 'chapel') return 'church';
    if (['barn', 'cowshed', 'stable', 'shed', 'farm_auxiliary', 'hut', 'hay'].includes(kind) || plan.size < 45) {
        return altitude < 2300 ? 'stadel' : 'mountain';
    }
    if (altitude > 1950) return 'mountain';
    const hotel = kind === 'hotel' || plan.place?.kind === 'hotel';
    if (hotel || plan.size > 420) return plan.size > 1100 ? 'grand' : 'hotel';
    if (kind === 'apartments' || plan.size > 200) return 'chalet';
    return random() < 0.55 ? 'old' : 'chalet';
}

function signLook(place: Place): SignLook {
    if (place.kind === 'hotel' || place.kind === 'hut') return 'hotel';
    if (place.kind === 'sports') return 'sports';
    if (place.kind === 'restaurant' || place.kind === 'cafe' || place.kind === 'bar') return 'food';
    return 'shop';
}

// ---------- ONE BUILDING ----------

function addBuilding(mesh: (m: MaterialKey) => VillageMesh, plan: Plan, ground: ResortGround, streets: StreetIndex, signs: SignAtlas, windows: WindowDetails): boolean {
    const { outline, style, size } = plan;
    const random = hashRandom(plan.centre[0], plan.centre[1]);

    // the ground along the walls: from its lowest to its highest point
    let low = Infinity, high = -Infinity;
    for (const [x, z] of outline) {
        const h = ground.landHeight(x, z);
        low = Math.min(low, h);
        high = Math.max(high, h);
    }

    // how tall: from the map, else from the footprint (and the style)
    let storeys = plan.building.levels || (
        style === 'stadel' ? 1.25 :
        style === 'church' ? 4.5 :
        style === 'grand' ? 5 + Math.floor(random() * 2) :
        style === 'hotel' ? 3 + Math.floor(random() * 3) :
        style === 'mountain' ? (size < 150 ? 1.6 : 2.4) :
        size < 90 ? 2 + Math.floor(random() * 2) : size < 220 ? 3 + Math.floor(random() * 2) : 4);
    storeys = Math.min(storeys, 9);
    // stadels stand on stilts
    const raised = style === 'stadel' ? 0.85 : 0;
    const floorY = style === 'stadel' ? high + raised : low - 0.5;
    const wallTop = high + raised + storeys * STOREY;
    wallTops.set(plan.building.outline, wallTop);

    // what it's built of, floor by floor
    const groundStyle: FacadeStyle = style === 'stadel' ? 'barn' : style === 'grand' || style === 'church' ? 'plaster' : 'stone';
    const upperStyle: FacadeStyle = style === 'old' ? 'logs' : style === 'stadel' ? 'barn' :
        style === 'hotel' || style === 'grand' || style === 'church' ? 'plaster' :
        style === 'mountain' ? (random() < 0.5 ? 'logs' : 'boards') : 'boards';
    // hotels often have a wooden top floor
    const woodTop = style === 'hotel' && random() < 0.6;
    const tint = styleTint(style, upperStyle, random);
    const stoneTint: RGB = groundStyle === 'stone' ? shade(0.85 + random() * 0.15) : tint;
    const stoneTop = high + raised + (style === 'stadel' ? 0 : Math.min(STOREY, storeys * STOREY * 0.5));
    const bay = style === 'church' ? 4.6 : 2.7 + random() * 0.6;    // metres of wall per window bay
    const offset = Math.floor(random() * FACADE_BAYS);

    // the shop front: on the ground floor, on the walls facing a street
    const shop = plan.place && SHOP_KINDS.has(plan.place.kind) && style !== 'stadel';
    const shopWalls = shop ? streetWalls(outline, streets, plan.place!.point) : new Set<number>();

    // ---- walls ----
    let along = 0;
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const length = Math.hypot(bx - ax, bz - az);
        const u0 = along / bay + offset, u1 = (along + length) / bay + offset;
        along += length;
        const out = [az - bz, 0, bx - ax];          // (outwards: the outline runs clockwise seen from above)
        const wall = (y0: number, y1: number, facade: FacadeStyle, color: RGB, floor = high + raised, storey = STOREY) => {
            if (y1 <= y0 + 0.01) return;
            const v = (y: number) => -(y - floor) / storey;
            mesh(facade).face(
                [[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]],
                [[u0 / FACADE_BAYS, v(y0)], [u1 / FACADE_BAYS, v(y0)], [u1 / FACADE_BAYS, v(y1)], [u0 / FACADE_BAYS, v(y1)]],
                color, out);
            // the old chalets' corners: the logs cross and stick out, at
            // both ends of the wall (outside corners only)
            if ((facade === 'logs' || facade === 'barn') && length > 1) {
                const tx = (bx - ax) / length, tz = (bz - az) / length;
                const yb = y0 - floor, yt = y1 - floor;
                const prev = outline[(i - 1 + outline.length) % outline.length], next = outline[(i + 2) % outline.length];
                // (an outside corner: the walls turn the same way as the outline runs)
                const turn = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
                const odd = i % 2 === 1;
                if (turn(prev, [ax, az], [bx, bz]) < 0) windows.add({ x: ax, z: az, y0: floor + yb, y1: floor + yt, tx, tz, nx: -tz, nz: tx, end: false, odd });
                if (turn([ax, az], [bx, bz], next) < 0) windows.add({ x: bx, z: bz, y0: floor + yb, y1: floor + yt, tx, tz, nx: -tz, nz: tx, end: true, odd });
            }
            // the painted windows, built in 3D over the picture (windowDetails.ts)
            const layouts = WINDOW_LAYOUTS[facade];
            if (!layouts || storey !== STOREY || length < 1) return;
            const tx = (bx - ax) / length, tz = (bz - az) / length;
            const scale = bay / 3;
            for (let n = Math.ceil(u0 - 0.5); n <= Math.floor(u1 - 0.5); n++) {
                const layout = layouts[((n % FACADE_BAYS) + FACADE_BAYS) % FACADE_BAYS];
                if (!layout) continue;
                const d = (n + 0.5 - u0) * bay, w = layout.w * scale;
                const reach = w / 2 + (layout.shutters ? w / 2 + 0.12 : 0.18);
                if (d - reach < 0.15 || d + reach > length - 0.15) continue;      // (cut by the corner)
                const x = ax + tx * d, z = az + tz * d;
                const below = ground.landHeight(x, z);
                for (let k = Math.floor((y0 - floor) / storey) - 1; k <= Math.ceil((y1 - floor) / storey); k++) {
                    const y = floor + k * storey + layout.sill;
                    if (y < y0 + 0.12 || y + layout.h > y1 - 0.12 || y < below + 0.35) continue;
                    windows.add({ x, z, y, tx, tz, nx: -tz, nz: tx, w, h: layout.h, facade, layout });
                }
            }
        };
        if (style === 'stadel') {
            wall(floorY, wallTop, 'barn', tint);
            continue;
        }
        if (style === 'church') {
            // (one tall window per bay, the whole height of the wall)
            wall(floorY, high, 'plaster', shade(0.75), high);
            wall(high, wallTop, 'church', WHITE_WALL, high, wallTop - high);
            continue;
        }
        if (shopWalls.has(i)) {
            // the shop front starts at the street in front of this wall:
            // one storey of shop windows, stone below (on a slope) and above
            const street = Math.min(ground.landHeight(ax, az), ground.landHeight(bx, bz));
            const shopTop = Math.min(street + STOREY, wallTop - 0.5);
            wall(floorY, street, groundStyle, stoneTint);
            wall(street, shopTop, 'shop', WHITE_WALL, street);
            wall(shopTop, stoneTop, groundStyle, stoneTint);
            if (stoneTop < shopTop) {
                // (the upper floors start above the shop)
                wall(shopTop, wallTop, upperStyle, tint);
                continue;
            }
        } else {
            wall(floorY, stoneTop, groundStyle, stoneTint);
        }
        if (woodTop && storeys >= 3) {
            wall(stoneTop, wallTop - STOREY, upperStyle, tint);
            wall(wallTop - STOREY, wallTop, 'boards', shade(0.7 + random() * 0.2));
        } else {
            wall(stoneTop, wallTop, upperStyle, tint);
        }
    }

    // ---- the front door: one, at street level, on the street side ----
    if (!shop && style !== 'stadel' && style !== 'church') {
        addFrontDoor(mesh('plain'), outline, plan.centre, ground, streets, bay, offset, style, random);
    }

    // ---- the roof, over the best-fitting rectangle ----
    const frame = roofFrame(outline, ground);
    // (an odd-shaped building, an L or round a courtyard, gets a flat
    // snowy roof that follows its outline: one big pitched roof over its
    // rectangle would hang out over the street)
    const fill = size / (4 * frame.halfLength * frame.halfWidth);
    // (big buildings need to fill their rectangle better: a missing
    // corner of a big block leaves a lot of roof over nothing)
    const needFill = size > 300 ? 0.9 : size > 150 ? 0.86 : 0.8;
    if (fill < needFill && style !== 'church') {
        if (style === 'stadel') addFlatRoof(mesh('plain'), outline, wallTop);
        else addEaveSkirt(mesh, outline, wallTop, style === 'grand' ? 0.9 : 1.1, 0.42, random);
        // balconies along its long walls (it has no rectangle to hang them on)
        if (style === 'hotel' || style === 'grand' || style === 'chalet' || style === 'old') {
            addWallBalconies(mesh, outline, style, high + raised, storeys, streets, random);
        }
        const chimneyAt = outline[Math.floor(random() * outline.length)];
        const inX = plan.centre[0] - chimneyAt[0], inZ = plan.centre[1] - chimneyAt[1], inL = Math.hypot(inX, inZ) || 1;
        const cx = chimneyAt[0] + inX / inL * 1.5, cz = chimneyAt[1] + inZ / inL * 1.5;
        addChimney(mesh('plain'), { ...frame, cx, cz }, 0, 0, wallTop + 0.2, wallTop + 0.2);
        // can't walk through it: circles just inside its walls
        for (let i = 0; i < outline.length; i++) {
            const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
            const length = Math.hypot(bx - ax, bz - az);
            const nx = (bz - az) / (length || 1), nz = -(bx - ax) / (length || 1);     // inwards
            for (let d = 0; d <= length; d += 1.6) {
                const t = length ? d / length : 0;
                addObstacle(ax + (bx - ax) * t + nx * 1.1, az + (bz - az) * t + nz * 1.1, 1.4, 'house');
            }
        }
        if (plan.sign !== undefined) addSign(mesh('sign'), plan, signs.rows[plan.sign], outline, streets, ground, high, wallTop, shopWalls);
        addHouse({ outline, wallTop, eaves: style === 'stadel' ? 0.3 : style === 'grand' ? 0.9 : 1.1, slope: 0.42 });
        return true;
    }
    const pitchDegrees = style === 'grand' ? 17 : style === 'mountain' ? 19 : style === 'church' ? 30 : 21 + random() * 3;
    // (a wide building gets a flatter roof: the ridge stays at most
    // about 4.5 m above the eaves, as on the big hotels in the village)
    const pitch = Math.min(Math.tan(pitchDegrees * Math.PI / 180), (style === 'church' ? 8 : 4.5) / Math.max(1, frame.halfWidth));
    // (Valais roofs reach well out over the walls, to keep snow off them)
    const overhang = style === 'grand' ? 0.9 : style === 'stadel' ? 0.6 : style === 'hotel' ? 1.0 + random() * 0.3 : 1.1 + random() * 0.4;
    const gableFacade: FacadeStyle = woodTop ? 'boards' : upperStyle;
    const gableTint = woodTop ? shade(0.8) : tint;
    addRoof(mesh, frame, wallTop, pitch, overhang, gableFacade, gableTint, bay, offset, high + raised,
        style === 'church' ? METAL_ROOF : SNOW, random, style !== 'church' && style !== 'grand', style !== 'church');

    // ---- the rest: chimneys, balconies, stilts, the tower, signs ----
    const ridge = wallTop + frame.halfWidth * pitch;
    if (style !== 'stadel' && style !== 'church' && frame.halfLength > 2.5) {
        const chimneys = style === 'hotel' || style === 'grand' ? 2 : 1;
        for (let k = 0; k < chimneys; k++) {
            const l = (random() - 0.5) * frame.halfLength * 1.2;
            const w = (random() < 0.5 ? -1 : 1) * frame.halfWidth * 0.3;
            addChimney(mesh('plain'), frame, l, w, wallTop + (frame.halfWidth - Math.abs(w)) * pitch, ridge);
        }
    }
    if (style === 'old' || style === 'chalet' || style === 'hotel' || style === 'mountain' || style === 'grand') {
        if (!addBalconies(mesh, plan, frame, style, high + raised, storeys, ground, random) && style !== 'mountain') {
            addWallBalconies(mesh, outline, style, high + raised, storeys, streets, random);
        }
    }
    if (style === 'stadel') addStilts(mesh('plain'), outline, frame, ground, high + raised);
    if (style === 'church') addTower(mesh, frame, high, wallTop, plan.building.kind === 'chapel' || size < 250);
    if (plan.sign !== undefined) addSign(mesh('sign'), plan, signs.rows[plan.sign], outline, streets, ground, high, wallTop, shopWalls);

    // ---- you can't ski through it: its walls (houseWalls.ts), and
    // circles along its length for everything that keeps clear of it ----
    addHouse({ outline, wallTop, eaves: overhang, slope: pitch, ridge: { cx: frame.cx, cz: frame.cz, vx: frame.vx, vz: frame.vz, halfWidth: frame.halfWidth } });
    const count = Math.max(1, Math.round(frame.halfLength / Math.max(1, frame.halfWidth)));
    for (let k = 0; k < count; k++) {
        const l = count === 1 ? 0 : -frame.halfLength + frame.halfWidth + (k / (count - 1)) * (2 * frame.halfLength - 2 * frame.halfWidth);
        addObstacle(frame.cx + frame.ux * l, frame.cz + frame.uz * l, frame.halfWidth + 0.3, 'house');
    }
    return true;
}

// The colour each style's wood or render is tinted (multiplies the picture)
function styleTint(style: Style, facade: FacadeStyle, random: () => number): RGB {
    if (facade === 'plaster') {
        // white, cream or a hint of warm stone
        const pick = random();
        return pick < 0.5 ? [1, 1, 1] : pick < 0.8 ? [1, 0.97, 0.9] : [0.97, 0.93, 0.86];
    }
    if (style === 'stadel') return shade(0.6 + random() * 0.3);
    if (style === 'old') return shade(0.62 + random() * 0.3);
    // newer larch: from fresh honey to weathered brown-grey
    const age = random();
    return [0.95 - age * 0.35, 0.92 - age * 0.33, 0.88 - age * 0.28];
}

const shade = (k: number): RGB => [k, k, k];

// The walls nearest a street (for the shop front): those within a few
// metres of a street, else the one nearest the place itself
function streetWalls(outline: Point[], streets: StreetIndex, place: Point): Set<number> {
    const walls = new Set<number>();
    let nearest = -1, nearestD = Infinity;
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        if (Math.hypot(bx - ax, bz - az) < 3) continue;
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        const hit = streets.nearest(mx, mz, 9, s => s.kind !== 'path' && s.kind !== 'track');
        if (hit && hit.distance < hit.street.width / 2 + 5) walls.add(i);
        const d = Math.hypot(mx - place[0], mz - place[1]);
        if (d < nearestD) { nearestD = d; nearest = i; }
    }
    if (!walls.size && nearest >= 0) walls.add(nearest);
    return walls;
}

// The house's front door (built, not painted on the walls, so there's
// one, not one on every floor): on the longest wall facing a street (or
// the longest wall), where the wall's picture has a gap between two
// windows nearest the middle of that wall. A stone frame, a wooden door,
// a step and a little roof over it.
function addFrontDoor(plain: VillageMesh, outline: Point[], centre: Point, ground: ResortGround, streets: StreetIndex,
    bay: number, offset: number, style: Style, random: () => number) {
    const facing = streetWalls(outline, streets, centre);
    let best = -1, bestLength = 0, start = 0, along = 0;
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const length = Math.hypot(bx - ax, bz - az);
        // (a street-side wall wins over a longer one round the back)
        const score = length + (facing.has(i) ? 100 : 0);
        if (length >= 3 && score > bestLength) { bestLength = score; best = i; start = along; }
        along += length;
    }
    if (best < 0) return;
    const [ax, az] = outline[best], [bx, bz] = outline[(best + 1) % outline.length];
    const length = Math.hypot(bx - ax, bz - az);
    const tx = (bx - ax) / length, tz = (bz - az) / length;
    const nx = -tz, nz = tx;                            // (outwards: the outline runs clockwise seen from above)
    // between two windows: where the picture's bays meet, nearest the middle
    const u = (start + length / 2) / bay + offset;
    let d = (Math.round(u) - offset) * bay - start;
    if (d < 0.9 || d > length - 0.9) d = length / 2;
    const x = ax + tx * d, z = az + tz * d;
    const y = ground.landHeight(x + nx * 0.8, z + nz * 0.8);
    const at = (out: number): [number, number] => [x + nx * out, z + nz * out];
    const wood: RGB = style === 'old' ? [0.24, 0.15, 0.09] : style === 'hotel' || style === 'grand' ? [0.18, 0.12, 0.08] : [0.36, 0.23, 0.13];
    const STONE: RGB = [0.66, 0.64, 0.6];
    // the stone frame, the door in it, its handle
    let [px, pz] = at(0.04);
    box(plain, px, y + 1.2, pz, tx, tz, 0.68, 1.2, 0.05, STONE);
    [px, pz] = at(0.08);
    box(plain, px, y + 1.07, pz, tx, tz, 0.52, 1.07, 0.03, wood);
    // (panels: two darker grooves)
    [px, pz] = at(0.115);
    for (const k of [0.55, 1.5]) box(plain, px, y + k, pz, tx, tz, 0.4, 0.018, 0.006, [wood[0] * 0.6, wood[1] * 0.6, wood[2] * 0.6]);
    [px, pz] = at(0.13);
    box(plain, px + tx * 0.38, y + 1.05, pz + tz * 0.38, tx, tz, 0.025, 0.1, 0.025, [0.78, 0.64, 0.36]);
    // the step
    [px, pz] = at(0.3);
    box(plain, px, y + 0.08, pz, tx, tz, 0.8, 0.12, 0.3, STONE, false);
    // the little roof over it, on two brackets, snow on top
    [px, pz] = at(0.35);
    box(plain, px, y + 2.62, pz, tx, tz, 0.85, 0.05, 0.38, [0.3, 0.2, 0.13], false);
    box(plain, px, y + 2.71, pz, tx, tz, 0.82, 0.05, 0.36, SNOW);
    for (const s of [-0.7, 0.7]) {
        [px, pz] = at(0.2);
        box(plain, px + tx * s, y + 2.45, pz + tz * s, nx, nz, 0.2, 0.12, 0.04, [0.3, 0.2, 0.13]);
    }
    void random;
}

// ---------- ROOFS ----------

interface Frame {
    cx: number; cz: number;
    ux: number; uz: number;             // along the ridge
    vx: number; vz: number;             // across
    halfLength: number; halfWidth: number;
}

// The rectangle the roof covers. Ridges run along the long side; on a
// nearly square house the ridge runs down the slope (the gable end faces
// the valley, as the village's rules ask)
function roofFrame(outline: Point[], ground: ResortGround): Frame {
    const frame = bestRectangle(outline);
    if (frame.halfLength < frame.halfWidth * 1.3) {
        const e = 3;
        const gx = ground.landHeight(frame.cx + e, frame.cz) - ground.landHeight(frame.cx - e, frame.cz);
        const gz = ground.landHeight(frame.cx, frame.cz + e) - ground.landHeight(frame.cx, frame.cz - e);
        if (Math.hypot(gx, gz) > 0.3 && Math.abs(gx * frame.vx + gz * frame.vz) > Math.abs(gx * frame.ux + gz * frame.uz)) {
            return {
                ...frame,
                ux: frame.vx, uz: frame.vz, vx: -frame.ux, vz: -frame.uz,
                halfLength: frame.halfWidth, halfWidth: frame.halfLength
            };
        }
    }
    return frame;
}

function addRoof(mesh: (m: MaterialKey) => VillageMesh, f: Frame, wallTop: number, pitch: number, overhang: number,
    gableFacade: FacadeStyle, gableTint: RGB, bay: number, offset: number, base: number, cover: RGB,
    random: () => number, icicles: boolean, rafters = true) {
    const at = (l: number, w: number, y: number) => [f.cx + f.ux * l + f.vx * w, y, f.cz + f.uz * l + f.vz * w];
    const halfL = f.halfLength + overhang, halfW = f.halfWidth + overhang;
    const ridge = wallTop + f.halfWidth * pitch;
    const eave = wallTop - overhang * pitch;
    const plain = mesh('plain');
    const snowUp = DECK + (cover === SNOW ? SNOW_ON_ROOF : 0.02);
    const up = [0, 1, 0];

    for (const side of [1, -1]) {
        const out = [f.vx * side, 0, f.vz * side];
        const slopeOut = [f.vx * side * pitch, 1, f.vz * side * pitch];
        // underside: the rafters you see under the eaves
        plain.face([at(-halfL, 0, ridge), at(halfL, 0, ridge), at(halfL, halfW * side, eave), at(-halfL, halfW * side, eave)],
            null, SOFFIT, [-slopeOut[0], -1, -slopeOut[2]]);
        // the rafters themselves, sticking out past the wall to the eave
        if (rafters) {
            const count = Math.max(2, Math.round((2 * halfL) / RAFTER_SPACING));
            for (let k = 0; k <= count; k++) {
                const l = -halfL + 0.12 + (k / count) * (2 * halfL - 0.24);
                rafter(plain, at(l, f.halfWidth * side, wallTop), at(l, halfW * side, eave), [f.ux, 0, f.uz], out);
            }
        }
        // the stone slabs' edge along the eave, then the snow on top
        plain.face([at(-halfL, halfW * side, eave), at(halfL, halfW * side, eave), at(halfL, halfW * side, eave + DECK), at(-halfL, halfW * side, eave + DECK)],
            null, SLATE, out);
        plain.face([at(-halfL, halfW * side, eave + DECK), at(halfL, halfW * side, eave + DECK), at(halfL, halfW * side, eave + snowUp), at(-halfL, halfW * side, eave + snowUp)],
            null, cover, out);
        plain.face([at(-halfL, 0, ridge + snowUp), at(halfL, 0, ridge + snowUp), at(halfL, halfW * side, eave + snowUp), at(-halfL, halfW * side, eave + snowUp)],
            null, cover, slopeOut);
        // the verge (the roof's thickness seen from the gable end)
        for (const end of [1, -1]) {
            const endOut = [f.ux * end, 0, f.uz * end];
            plain.face([at(halfL * end, 0, ridge), at(halfL * end, halfW * side, eave), at(halfL * end, halfW * side, eave + DECK), at(halfL * end, 0, ridge + DECK)],
                null, DARK_WOOD, endOut);
            plain.face([at(halfL * end, 0, ridge + DECK), at(halfL * end, halfW * side, eave + DECK), at(halfL * end, halfW * side, eave + snowUp), at(halfL * end, 0, ridge + snowUp)],
                null, cover, endOut);
        }
        // icicles hanging from the eaves
        if (icicles) {
            const ice = mesh('ice');
            for (let l = -halfL + 0.3; l < halfL - 0.3; l += 0.55) {
                if (random() > 0.35) continue;
                const length = 0.12 + random() * random() * 0.6;
                const w = halfW * side + side * 0.02;
                const top = eave + 0.02;
                const [x, , z] = at(l + (random() - 0.5) * 0.3, w, top);
                const r = 0.025 + length * 0.03;
                ice.face([[x - f.ux * r, top, z - f.uz * r], [x + f.ux * r, top, z + f.uz * r], [x, top - length, z]], null, [0.85, 0.92, 1], out);
                ice.face([[x - f.vx * r, top, z - f.vz * r], [x + f.vx * r, top, z + f.vz * r], [x, top - length, z]], null, [0.85, 0.92, 1], [f.ux, 0, f.uz]);
            }
        }
    }
    // the purlins: the long beams under the roof, their ends showing
    // under the verge at both gables (the ridge beam and one each side)
    if (rafters) {
        for (const w of [0, f.halfWidth * 0.55, -f.halfWidth * 0.55]) {
            const y = ridge - Math.abs(w) * pitch - 0.2;
            for (const end of [1, -1]) {
                const l = end * (halfL - overhang / 2 + 0.05);
                const [x, , z] = at(l, w, y);
                box(plain, x, y, z, f.ux, f.uz, overhang / 2 + 0.05, 0.12, 0.09, RAFTERS, false);
            }
        }
    }

    // the snow along the ridge: a soft rounded top
    plain.face([at(-halfL, -0.25, ridge + snowUp - 0.25 * pitch), at(halfL, -0.25, ridge + snowUp - 0.25 * pitch), at(halfL, 0, ridge + snowUp + 0.08), at(-halfL, 0, ridge + snowUp + 0.08)],
        null, cover, [-f.vx, 2, -f.vz]);
    plain.face([at(-halfL, 0.25, ridge + snowUp - 0.25 * pitch), at(halfL, 0.25, ridge + snowUp - 0.25 * pitch), at(halfL, 0, ridge + snowUp + 0.08), at(-halfL, 0, ridge + snowUp + 0.08)],
        null, cover, [f.vx, 2, f.vz]);
    void up;

    // gable ends: triangles of wall closing the roof (windows and all)
    for (const end of [1, -1]) {
        const l = f.halfLength * end;
        const v = (y: number) => -(y - base) / STOREY;
        const u = (w: number) => ((w + f.halfWidth) / bay + offset) / FACADE_BAYS;
        mesh(gableFacade).face(
            [at(l, -f.halfWidth, wallTop), at(l, f.halfWidth, wallTop), at(l, 0, ridge)],
            [[u(-f.halfWidth), v(wallTop)], [u(f.halfWidth), v(wallTop)], [u(0), v(ridge)]],
            gableTint, [f.ux * end, 0, f.uz * end]);
    }
}

// A rafter end under the eaves: a dark beam (0.1 m wide, 0.14 m deep)
// along the roof's slope from the wall `a` to the eave `b`, just under
// the boards. `along`: the way the roof's ridge runs; `out`: away from the wall.
const RAFTER_SPACING = 0.9;
function rafter(plain: VillageMesh, a: number[], b: number[], along: number[], out: number[]) {
    const hw = 0.05, depth = 0.14;
    const p = (q: number[], side: number, down: number) => [q[0] + along[0] * hw * side, q[1] - 0.02 - down, q[2] + along[2] * hw * side];
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const below = [-dx * dy, dx * dx + dz * dz, -dz * dy];         // (perpendicular to the slope, upwards)
    const len = Math.hypot(below[0], below[1], below[2]) || 1;
    plain.face([p(a, -1, depth), p(b, -1, depth), p(b, 1, depth), p(a, 1, depth)], null, RAFTERS, [-below[0] / len, -below[1] / len, -below[2] / len]);
    for (const side of [-1, 1]) {
        plain.face([p(a, side, 0), p(b, side, 0), p(b, side, depth), p(a, side, depth)], null, RAFTERS, [along[0] * side, 0, along[2] * side]);
    }
    // the end, cut plumb
    plain.face([p(b, -1, 0), p(b, 1, 0), p(b, 1, depth), p(b, -1, depth)], null, DARK_WOOD, out);
}

// A roof edge round an odd-shaped building (an L, a block round a
// courtyard) with a flat top: the roof slopes down past the walls to
// eaves like a pitched roof's, rafters and snow and all, so from the
// street it looks like the real thing (its flat middle can't be seen).
function addEaveSkirt(mesh: (m: MaterialKey) => VillageMesh, outline: Point[], wallTop: number, overhang: number, pitch: number,
    random: () => number) {
    const plain = mesh('plain');
    const n = outline.length;
    const top = wallTop + DECK + SNOW_ON_ROOF;
    const eave = wallTop - overhang * pitch;
    // each wall's outward direction, then each corner pushed out along both
    const normals = outline.map((a, i) => {
        const b = outline[(i + 1) % n];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [(a[1] - b[1]) / length, (b[0] - a[0]) / length];
    });
    const pushed = outline.map((a, i) => {
        const n1 = normals[(i + n - 1) % n], n2 = normals[i];
        let mx = n1[0] + n2[0], mz = n1[1] + n2[1];
        const ml = Math.hypot(mx, mz);
        if (ml < 1e-3) { mx = n2[0]; mz = n2[1]; } else { mx /= ml; mz /= ml; }
        const cos = Math.max(0.5, mx * n2[0] + mz * n2[1]);          // (no long spikes at sharp corners)
        return [a[0] + mx * overhang / cos, a[1] + mz * overhang / cos];
    });
    // the flat middle
    for (const [a, b, c] of triangulate(outline)) {
        plain.face([[a[0], top, a[1]], [b[0], top, b[1]], [c[0], top, c[1]]], null, SNOW, [0, 1, 0]);
    }
    const ice = mesh('ice');
    for (let i = 0; i < n; i++) {
        const a = outline[i], b = outline[(i + 1) % n], pa = pushed[i], pb = pushed[(i + 1) % n];
        const [nx, nz] = normals[i];
        const out = [nx, 0, nz], slopeOut = [nx * pitch, 1, nz * pitch];
        // boards underneath, the slabs' edge, the snow on top and its edge
        plain.face([[a[0], wallTop, a[1]], [b[0], wallTop, b[1]], [pb[0], eave, pb[1]], [pa[0], eave, pa[1]]], null, SOFFIT, [-slopeOut[0], -1, -slopeOut[2]]);
        plain.face([[pa[0], eave, pa[1]], [pb[0], eave, pb[1]], [pb[0], eave + DECK, pb[1]], [pa[0], eave + DECK, pa[1]]], null, SLATE, out);
        plain.face([[pa[0], eave + DECK, pa[1]], [pb[0], eave + DECK, pb[1]], [pb[0], eave + DECK + SNOW_ON_ROOF, pb[1]], [pa[0], eave + DECK + SNOW_ON_ROOF, pa[1]]], null, SNOW, out);
        plain.face([[a[0], top, a[1]], [b[0], top, b[1]], [pb[0], eave + DECK + SNOW_ON_ROOF, pb[1]], [pa[0], eave + DECK + SNOW_ON_ROOF, pa[1]]], null, SNOW, slopeOut);
        // rafters along this wall
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const tx = (b[0] - a[0]) / (length || 1), tz = (b[1] - a[1]) / (length || 1);
        for (let d = 0.4; d < length - 0.3; d += RAFTER_SPACING) {
            const x = a[0] + tx * d, z = a[1] + tz * d;
            rafter(plain, [x, wallTop, z], [x + nx * overhang, eave, z + nz * overhang], [tx, 0, tz], out);
        }
        // and a few icicles
        for (let d = 0.3; d < length; d += 0.55) {
            if (random() > 0.3) continue;
            const t = d / length;
            const x = pa[0] + (pb[0] - pa[0]) * t, z = pa[1] + (pb[1] - pa[1]) * t;
            const icicle = 0.12 + random() * random() * 0.6, r = 0.025 + icicle * 0.03;
            ice.face([[x - tx * r, eave, z - tz * r], [x + tx * r, eave, z + tz * r], [x, eave - icicle, z]], null, [0.85, 0.92, 1], out);
        }
    }
}

function addChimney(plain: VillageMesh, f: Frame, l: number, w: number, roofY: number, ridge: number) {
    const x = f.cx + f.ux * l + f.vx * w, z = f.cz + f.uz * l + f.vz * w;
    const top = Math.max(roofY + 1.1, ridge + 0.5);
    const bottom = roofY - 0.3;
    box(plain, x, (top + bottom) / 2, z, f.ux, f.uz, 0.32, (top - bottom) / 2, 0.32, [0.55, 0.53, 0.5]);
    // a stone slab on top, on little posts, with snow on it
    box(plain, x, top + 0.2, z, f.ux, f.uz, 0.48, 0.04, 0.48, SLATE, false);
    box(plain, x, top + 0.3, z, f.ux, f.uz, 0.42, 0.07, 0.42, SNOW);
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        box(plain, x + (f.ux * a + f.vx * b) * 0.26, top + 0.08, z + (f.uz * a + f.vz * b) * 0.26, f.ux, f.uz, 0.05, 0.08, 0.05, [0.5, 0.48, 0.45]);
    }
}

// A flat roof following the outline: snow on top, its edge showing the
// slabs under the snow
function addFlatRoof(plain: VillageMesh, outline: Point[], wallTop: number) {
    const top = wallTop + DECK + SNOW_ON_ROOF;
    for (const [a, b, c] of triangulate(outline)) {
        plain.face([[a[0], top, a[1]], [b[0], top, b[1]], [c[0], top, c[1]]], null, SNOW, [0, 1, 0]);
    }
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const out = [az - bz, 0, bx - ax];          // (outwards: the outline runs clockwise seen from above)
        plain.face([[ax, wallTop - 0.05, az], [bx, wallTop - 0.05, bz], [bx, wallTop + DECK, bz], [ax, wallTop + DECK, az]], null, SLATE, out);
        plain.face([[ax, wallTop + DECK, az], [bx, wallTop + DECK, bz], [bx, top, bz], [ax, top, az]], null, SNOW, out);
    }
}

// Cuts an outline (any shape without holes) into triangles: "ear
// clipping" – keep cutting off a corner whose triangle has no other
// corner inside it
function triangulate(points: Point[]): [Point, Point, Point][] {
    const pts = signedArea(points) < 0 ? points.slice().reverse() : points.slice();
    const result: [Point, Point, Point][] = [];
    const idx = pts.map((_, i) => i);
    const cross = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const inside = (p: Point, a: Point, b: Point, c: Point) => cross(a, b, p) > 0 && cross(b, c, p) > 0 && cross(c, a, p) > 0;
    let guard = 0;
    while (idx.length > 3 && guard++ < 5000) {
        let cut = false;
        for (let i = 0; i < idx.length; i++) {
            const a = pts[idx[(i + idx.length - 1) % idx.length]], b = pts[idx[i]], c = pts[idx[(i + 1) % idx.length]];
            if (cross(a, b, c) <= 0) continue;          // a dent, not a corner sticking out
            if (idx.some(j => { const p = pts[j]; return p !== a && p !== b && p !== c && inside(p, a, b, c); })) continue;
            result.push([a, b, c]);
            idx.splice(i, 1);
            cut = true;
            break;
        }
        if (!cut) break;            // (a messy outline: give up on the rest)
    }
    if (idx.length === 3) result.push([pts[idx[0]], pts[idx[1]], pts[idx[2]]]);
    return result;
}

// ---------- BALCONIES ----------
// Wooden balconies on the upper floors: on the valley end of a chalet
// (and sometimes the sunny long side), along both long sides of a hotel.
// At most 1.4 m deep and 2/3 of the wall long, as the rules say.

function addBalconies(mesh: (m: MaterialKey) => VillageMesh, plan: Plan, f: Frame, style: Style,
    base: number, storeys: number, ground: ResortGround, random: () => number): boolean {
    // only where the roof's rectangle really is the house's shape (else a
    // balcony could float in the air beside an L-shaped house)
    if (plan.size < (f.halfLength * f.halfWidth * 4) * 0.85) return false;
    const faces: { nx: number; nz: number; half: number; distance: number }[] = [];
    const endFace = (end: number) => ({ nx: f.ux * end, nz: f.uz * end, half: f.halfWidth, distance: f.halfLength });
    const sideFace = (side: number) => ({ nx: f.vx * side, nz: f.vz * side, half: f.halfLength, distance: f.halfWidth });
    // the valley end: where the ground is lower
    const h = (l: number) => ground.landHeight(f.cx + f.ux * l, f.cz + f.uz * l);
    const valleyEnd = h(f.halfLength) < h(-f.halfLength) ? 1 : -1;
    const big = style === 'hotel' || style === 'grand';
    if (big) {
        faces.push(sideFace(1), sideFace(-1));
        // (and often round the valley end too)
        if (random() < 0.5) faces.push(endFace(valleyEnd));
    } else {
        faces.push(endFace(valleyEnd));
        // the sunny side (facing south, +z)
        if (random() < 0.5) faces.push(f.vz > 0 ? sideFace(1) : sideFace(-1));
    }
    const depth = big ? 1.3 : 1.1 + random() * 0.3;
    const wood = balconyWood(style, random);
    for (const face of faces) {
        const width = Math.min(face.half * 2 - 1, face.half * 2 * (big ? 0.85 : 0.67));
        if (width < 2) continue;
        const tx = -face.nz, tz = face.nx;              // along the wall
        const cx = f.cx + face.nx * face.distance, cz = f.cz + face.nz * face.distance;
        addBalconyStack(mesh, cx, cz, face.nx, face.nz, tx, tz, width, depth, base, storeys, wood, style, random);
    }
    return true;
}

// Balconies on an odd-shaped building: on its long walls, those away
// from a street for a chalet (the garden side), any for a hotel
function addWallBalconies(mesh: (m: MaterialKey) => VillageMesh, outline: Point[], style: Style,
    base: number, storeys: number, streets: StreetIndex, random: () => number) {
    if (storeys < 2) return;
    const big = style === 'hotel' || style === 'grand';
    const wood = balconyWood(style, random);
    const depth = big ? 1.3 : 1.2;
    const walls: { i: number; length: number }[] = [];
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const length = Math.hypot(bx - ax, bz - az);
        if (length >= (big ? 6 : 5)) walls.push({ i, length });
    }
    walls.sort((a, b) => b.length - a.length);
    let made = 0;
    for (const { i, length } of walls) {
        if (made >= (big ? 4 : 1)) break;
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const tx = (bx - ax) / length, tz = (bz - az) / length;
        const nx = -tz, nz = tx;                        // (outwards: the outline runs clockwise seen from above)
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        // (a chalet's go on the garden side; a hotel's may look over the
        // street, but then they're shallower)
        const overStreet = !!streets.nameAt(mx + nx * 2.5, mz + nz * 2.5);
        if (overStreet && !big) continue;
        // (not into another part of the same building)
        if (insidePolygon([mx + nx * 2, mz + nz * 2], outline)) continue;
        const width = Math.min(length - 1.2, length * (big ? 0.85 : 0.7));
        addBalconyStack(mesh, mx, mz, nx, nz, tx, tz, width, overStreet ? 1.0 : depth, base, storeys, wood, style, random);
        made++;
    }
}

function balconyWood(style: Style, random: () => number): RGB {
    if (style === 'old') return [0.3, 0.2, 0.14];
    const k = 0.85 + random() * 0.3;
    return [0.5 * k, 0.36 * k, 0.25 * k];
}

// One balcony on each upper floor of a wall: (cx, cz) the middle of the
// wall, (nx, nz) out of it, (tx, tz) along it
function addBalconyStack(mesh: (m: MaterialKey) => VillageMesh, cx: number, cz: number, nx: number, nz: number, tx: number, tz: number,
    width: number, depth: number, base: number, storeys: number, wood: RGB, style: Style, random: () => number) {
    const plain = mesh('plain');
    const railing = mesh('railing');
    const floors = Math.floor(storeys);
    // flower boxes on the rails: fir boughs in winter, on most chalets
    const boxes = style !== 'grand' && random() < 0.7;
    for (let k = 1; k < floors; k++) {
        const y = base + k * STOREY;
        const mid = depth / 2;
        const bx = cx + nx * mid, bz = cz + nz * mid;
        // the floor slab, its front edge and the brackets under it
        box(plain, bx, y - 0.08, bz, tx, tz, width / 2, 0.08, depth / 2, wood, false);
        for (let s = -1; s <= 1; s += width > 5 ? 0.5 : 1) {
            box(plain, bx + tx * s * (width / 2 - 0.3), y - 0.32, bz + tz * s * (width / 2 - 0.3), nx, nz, depth / 2 - 0.1, 0.16, 0.06, wood);
        }
        // the railing: the front and both ends (boards with cut-outs)
        const front = depth - 0.03;
        const corner = (a: number, out: number) => [cx + nx * out + tx * a, cz + nz * out + tz * a];
        const [fx0, fz0] = corner(-width / 2, front), [fx1, fz1] = corner(width / 2, front);
        const [wx0, wz0] = corner(-width / 2, 0), [wx1, wz1] = corner(width / 2, 0);
        const panel = (ax: number, az: number, qx: number, qz: number) => {
            const length = Math.hypot(qx - ax, qz - az);
            railing.face([[ax, y, az], [qx, y, qz], [qx, y + 1, qz], [ax, y + 1, az]],
                [[0, 1], [length, 1], [length, 0], [0, 0]], [1, 1, 1]);
        };
        panel(fx0, fz0, fx1, fz1);
        panel(wx0, wz0, fx0, fz0);
        panel(fx1, fz1, wx1, wz1);
        // the hand rail along the top
        box(plain, cx + nx * front, y + 1.02, cz + nz * front, tx, tz, width / 2 + 0.03, 0.03, 0.06, wood);
        if (boxes) {
            const boxW = Math.min(1.1, width / 3);
            for (const s of width > 3.5 ? [-0.6, 0, 0.6] : [0]) {
                const ox = cx + nx * (front + 0.12) + tx * s * width / 2, oz = cz + nz * (front + 0.12) + tz * s * width / 2;
                box(plain, ox, y + 0.88, oz, tx, tz, boxW / 2, 0.1, 0.1, [0.28, 0.18, 0.11]);
                box(plain, ox, y + 1.0, oz, tx, tz, boxW / 2 - 0.03, 0.05, 0.11, [0.07, 0.13, 0.08]);
                box(plain, ox, y + 1.06, oz, tx, tz, boxW / 2 - 0.1, 0.02, 0.07, SNOW);
            }
        }
        // snow along the top rail of the top balcony
        if (k === floors - 1) {
            box(plain, cx + nx * front, y + 1.07, cz + nz * front, tx, tz, width / 2, 0.03, 0.06, SNOW);
        }
    }
}

// ---------- STADEL STILTS ----------
// Short wooden posts, each topped by a flat round stone, then the barn

function addStilts(plain: VillageMesh, outline: Point[], f: Frame, ground: ResortGround, floor: number) {
    const spots: Point[] = [];
    for (const a of [-1, 0, 1]) for (const b of [-1, 1]) {
        if (a === 0 && f.halfLength < 3.5) continue;
        const l = a * (f.halfLength - 0.4), w = b * (f.halfWidth - 0.4);
        spots.push([f.cx + f.ux * l + f.vx * w, f.cz + f.uz * l + f.vz * w]);
    }
    for (const [x, z] of spots) {
        const g = ground.landHeight(x, z) - 0.2;
        const discY = floor - 0.12;
        if (discY - g > 0.05) box(plain, x, (g + discY) / 2, z, f.ux, f.uz, 0.15, (discY - g) / 2, 0.15, DARK_WOOD);
        // the stone disc (an octagon)
        for (let k = 0; k < 8; k++) {
            const a0 = (k / 8) * Math.PI * 2, a1 = ((k + 1) / 8) * Math.PI * 2, r = 0.42;
            const p0 = [x + Math.cos(a0) * r, discY, z + Math.sin(a0) * r], p1 = [x + Math.cos(a1) * r, discY, z + Math.sin(a1) * r];
            const q0 = [p0[0], discY + 0.1, p0[2]], q1 = [p1[0], discY + 0.1, p1[2]];
            plain.face([p0, p1, q1, q0], null, STONE_DISC, [Math.cos((a0 + a1) / 2), 0, Math.sin((a0 + a1) / 2)]);
            plain.face([[x, discY + 0.1, z], q0, q1], null, STONE_DISC, [0, 1, 0]);
        }
        box(plain, x, discY + 0.1 + (floor - discY - 0.1) / 2 + 0.01, z, f.ux, f.uz, 0.14, Math.max(0.02, (floor - discY - 0.1) / 2), 0.14, DARK_WOOD);
    }
    // the floor's underside
    const at = (l: number, w: number) => [f.cx + f.ux * l + f.vx * w, floor, f.cz + f.uz * l + f.vz * w];
    plain.face([at(-f.halfLength, -f.halfWidth), at(f.halfLength, -f.halfWidth), at(f.halfLength, f.halfWidth), at(-f.halfLength, f.halfWidth)],
        null, DARK_WOOD, [0, -1, 0]);
    void outline;
}

// ---------- THE CHURCH TOWER ----------
// A square white tower at one end, a clock band, and a tall grey spire

function addTower(mesh: (m: MaterialKey) => VillageMesh, f: Frame, ground: number, wallTop: number, chapel: boolean) {
    // (a chapel: a little bell tower; the village church: a tall one)
    const half = chapel ? Math.min(1.3, f.halfWidth * 0.5) : Math.min(3.4, f.halfWidth * 0.75);
    const l = -(f.halfLength - half);
    const x = f.cx + f.ux * l, z = f.cz + f.uz * l;
    const top = chapel ? wallTop + 3 : Math.max(wallTop + 12, ground + 27);
    const plaster = mesh('plaster');
    const plain = mesh('plain');
    for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2;
        const nx = f.ux * Math.cos(a) + f.vx * Math.sin(a), nz = f.uz * Math.cos(a) + f.vz * Math.sin(a);
        const tx = -nz, tz = nx;
        const p = (s: number, y: number) => [x + nx * half + tx * s * half, y, z + nz * half + tz * s * half];
        const u = half * 2 / 3 / FACADE_BAYS;
        plaster.face([p(-1, ground - 0.5), p(1, ground - 0.5), p(1, top), p(-1, top)],
            [[0, -(ground - 0.5 - ground) / STOREY], [u, -(ground - 0.5 - ground) / STOREY], [u, -(top - ground) / STOREY], [0, -(top - ground) / STOREY]],
            [1, 1, 1], [nx, 0, nz]);
        // the clock: a dark disc with a gold ring, near the top
        const R = chapel ? 0.4 : 1;
        const cy = top - (chapel ? 0.8 : 2.2);
        for (let s = 0; s < 12; s++) {
            const a0 = (s / 12) * Math.PI * 2, a1 = ((s + 1) / 12) * Math.PI * 2;
            const c = [x + nx * (half + 0.05), cy, z + nz * (half + 0.05)];
            const q = (aa: number, r: number) => [c[0] + tx * Math.cos(aa) * r, cy + Math.sin(aa) * r, c[2] + tz * Math.cos(aa) * r];
            plain.face([c, q(a0, R), q(a1, R)], null, [0.12, 0.13, 0.15], [nx, 0, nz]);
            plain.face([q(a0, R), q(a0, R * 1.15), q(a1, R * 1.15), q(a1, R)], null, [0.75, 0.6, 0.25], [nx, 0, nz]);
        }
        // louvred openings for the bells
        if (!chapel) box(plain, x + nx * (half + 0.02), top - 4.6, z + nz * (half + 0.02), tx, tz, 0.6, 0.9, 0.03, [0.2, 0.2, 0.22]);
    }
    // a cornice, then the eight-sided spire
    box(plain, x, top + 0.15, z, f.ux, f.uz, half + 0.25, 0.15, half + 0.25, [0.85, 0.84, 0.8]);
    const spireTop = top + (chapel ? 4 : 17);
    const sides = 8;
    for (let k = 0; k < sides; k++) {
        const a0 = (k / sides) * Math.PI * 2 + Math.PI / 8, a1 = ((k + 1) / sides) * Math.PI * 2 + Math.PI / 8;
        const r = half * 1.05;
        const p0 = [x + Math.cos(a0) * r, top + 0.3, z + Math.sin(a0) * r], p1 = [x + Math.cos(a1) * r, top + 0.3, z + Math.sin(a1) * r];
        const mid = (a0 + a1) / 2;
        plain.face([p0, p1, [x, spireTop, z]], null, METAL_ROOF, [Math.cos(mid), 0.3, Math.sin(mid)]);
    }
    // the cross
    box(plain, x, spireTop + 0.9, z, f.ux, f.uz, 0.05, 0.9, 0.05, [0.8, 0.65, 0.25]);
    box(plain, x, spireTop + 1.3, z, f.ux, f.uz, 0.45, 0.05, 0.05, [0.8, 0.65, 0.25]);
}

// ---------- SIGNS ----------

function addSign(sign: VillageMesh, plan: Plan, row: SignAtlas['rows'][number], outline: Point[], streets: StreetIndex,
    ground: ResortGround, high: number, wallTop: number, shopWalls: Set<number>) {
    const hotel = plan.place!.kind === 'hotel' || plan.place!.kind === 'hut';
    // the wall: the shop front's (longest), else the one nearest a street
    let wallIndex = -1, best = -Infinity;
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 2.5) continue;
        let score = length;
        if (shopWalls.size) score += shopWalls.has(i) ? 100 : 0;
        else {
            const hit = streets.nearest((ax + bx) / 2, (az + bz) / 2, 20);
            score += hit ? 40 - hit.distance : 0;
        }
        if (score > best) { best = score; wallIndex = i; }
    }
    if (wallIndex < 0) return;
    const [ax, az] = outline[wallIndex], [bx, bz] = outline[(wallIndex + 1) % outline.length];
    const length = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / length, dz = (bz - az) / length;
    const nx = -dz, nz = dx;                          // outwards
    const height = hotel ? 0.75 : 0.42;
    const width = Math.min(length * 0.85, height * row.aspect);
    const h = width / row.aspect;
    // (a shop's sign: just above its windows, which start at the street)
    const street = Math.min(ground.landHeight(ax, az), ground.landHeight(bx, bz));
    const y0 = hotel ? Math.max(high + 2 * STOREY + 0.3, wallTop - 1.3) : (shopWalls.has(wallIndex) ? street : high) + 2.47;
    const mx = (ax + bx) / 2 + nx * 0.07, mz = (az + bz) / 2 + nz * 0.07;
    const p = (s: number, y: number) => [mx + dx * s * width / 2, y, mz + dz * s * width / 2];
    const [u0, v0, u1, v1] = row.uv;
    sign.face([p(-1, y0), p(1, y0), p(1, y0 + h), p(-1, y0 + h)], [[u0, v1], [u1, v1], [u1, v0], [u0, v0]], [1, 1, 1], [nx, 0, nz]);
}

// ---------- SHAPES ----------

function signedArea(points: Point[]): number {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
        const [ax, az] = points[i], [bx, bz] = points[(i + 1) % points.length];
        sum += ax * bz - bx * az;
    }
    return sum / 2;
}

function centroid(points: Point[]): Point {
    let x = 0, z = 0;
    for (const p of points) { x += p[0]; z += p[1]; }
    return [x / points.length, z / points.length];
}

function distanceToOutline(x: number, z: number, outline: Point[]): number {
    let best = Infinity;
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const sx = bx - ax, sz = bz - az, lengthSq = sx * sx + sz * sz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / lengthSq));
        best = Math.min(best, Math.hypot(x - ax - sx * t, z - az - sz * t));
    }
    return best;
}

// The middle of the village: where the most buildings stand close together
function villageMiddle(plans: Plan[]): Point {
    const counts = new Map<string, number>();
    let bestKey = '', bestCount = 0;
    for (const p of plans) {
        const key = `${Math.floor(p.centre[0] / 200)},${Math.floor(p.centre[1] / 200)}`;
        const n = (counts.get(key) ?? 0) + 1;
        counts.set(key, n);
        if (n > bestCount) { bestCount = n; bestKey = key; }
    }
    const [cx, cz] = bestKey.split(',').map(Number);
    return [(cx + 0.5) * 200, (cz + 0.5) * 200];
}

// The smallest rectangle around the outline, lined up with one of its
// walls: its centre, long axis (u), short axis (v) and half-sizes
function bestRectangle(points: Point[]): Frame {
    let best = { area: Infinity, cx: 0, cz: 0, ux: 1, uz: 0, vx: 0, vz: 1, halfLength: 0, halfWidth: 0 };
    for (let i = 0; i < points.length; i++) {
        const [ax, az] = points[i], [bx, bz] = points[(i + 1) % points.length];
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 0.5) continue;
        const ux = (bx - ax) / length, uz = (bz - az) / length;
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
        for (const [x, z] of points) {
            const u = x * ux + z * uz, v = -x * uz + z * ux;
            minU = Math.min(minU, u); maxU = Math.max(maxU, u);
            minV = Math.min(minV, v); maxV = Math.max(maxV, v);
        }
        const area = (maxU - minU) * (maxV - minV);
        if (area < best.area) {
            const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
            let halfLength = (maxU - minU) / 2, halfWidth = (maxV - minV) / 2;
            let axis = { ux, uz, vx: -uz, vz: ux };
            // the ridge runs along the long side
            if (halfWidth > halfLength) {
                [halfLength, halfWidth] = [halfWidth, halfLength];
                axis = { ux: -uz, uz: ux, vx: -ux, vz: -uz };
            }
            best = {
                area,
                cx: cu * ux - cv * uz, cz: cu * uz + cv * ux,
                ...axis, halfLength, halfWidth
            };
        }
    }
    const { area: _area, ...frame } = best;
    void _area;
    return frame;
}
