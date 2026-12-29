import * as pc from 'playcanvas';
import { glowsAtNight, setLampPositions } from './nightLights.ts';
import { app } from '../engine';
import { drawOnlyWhenSeen } from './drawDistance.ts';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { findTreeCollision } from '../world/obstacles';
import { applyMountainLight } from './terrainMaterial.ts';
import { createBankNormalMap, createPavingTexture, createRoadTextures, createStreetTexture, ROAD_REPEAT } from './villageTextures.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';
import type { Square, Street } from './villageData.ts';
import { insidePolygon } from './osm.ts';

// --------------------------------------------------
// THE VILLAGE STREETS
// Zermatt has no cars: its streets are packed snow in winter, trodden
// by walkers, electric taxis and horse carriages, with the snow from
// the plough piled up along both sides. At night old-style lanterns
// light them, and strings of fairy lights hang across the main streets.
// For Christmas there's a big tree on the station square, with the
// village's glowing "Lumi" crystals around it.
// --------------------------------------------------

const INDEX_CELL = 25;              // metres per square of the street index
const SAMPLE = 2;                   // metres between points along a street
const SHORTEST_PATH = 8;            // metres: no scraps of footpath between two pistes
const LAMP_SPACING = 26;            // metres between lamps (alternating sides)
const LIGHTS_SPACING = 30;          // metres between strings of fairy lights
const MESH_CELL = 500;              // metres per group of street pieces

// The kinds of street that are proper streets (snow banks, lamps)
const MAIN_KINDS = new Set(['pedestrian', 'living_street', 'residential', 'unclassified', 'tertiary', 'service']);

export interface StreetHit {
    street: Street;
    distance: number;               // metres from the centre line
    dirX: number;                   // the street's direction there
    dirZ: number;
}

// ---------- WHICH STREET IS HERE? ----------

export class StreetIndex {
    readonly streets: Street[];
    private readonly cells = new Map<number, number[]>();     // cell -> street * 4096 + segment

    constructor(streets: Street[]) {
        this.streets = streets;
        streets.forEach((street, s) => {
            for (let i = 1; i < street.points.length; i++) {
                const [ax, az] = street.points[i - 1], [bx, bz] = street.points[i];
                const reach = street.width / 2 + 2;
                for (let cz = Math.floor((Math.min(az, bz) - reach) / INDEX_CELL); cz <= Math.floor((Math.max(az, bz) + reach) / INDEX_CELL); cz++) {
                    for (let cx = Math.floor((Math.min(ax, bx) - reach) / INDEX_CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / INDEX_CELL); cx++) {
                        const key = this.key(cx, cz);
                        const list = this.cells.get(key);
                        if (list) list.push(s * 4096 + i);
                        else this.cells.set(key, [s * 4096 + i]);
                    }
                }
            }
        });
    }

    private key(cx: number, cz: number) {
        return (cz + 2000) * 5000 + (cx + 2000);
    }

    // The nearest street centre line within `reach` metres (null if none)
    nearest(x: number, z: number, reach: number, accept?: (street: Street, dirX: number, dirZ: number) => boolean): StreetHit | null {
        let best: StreetHit | null = null;
        const c0 = Math.floor((x - reach) / INDEX_CELL), c1 = Math.floor((x + reach) / INDEX_CELL);
        const r0 = Math.floor((z - reach) / INDEX_CELL), r1 = Math.floor((z + reach) / INDEX_CELL);
        for (let cz = r0; cz <= r1; cz++) for (let cx = c0; cx <= c1; cx++) {
            const list = this.cells.get(this.key(cx, cz));
            if (!list) continue;
            for (const code of list) {
                const street = this.streets[Math.floor(code / 4096)];
                const i = code % 4096;
                const [ax, az] = street.points[i - 1], [bx, bz] = street.points[i];
                const sx = bx - ax, sz = bz - az, lengthSq = sx * sx + sz * sz || 1;
                if (accept && !accept(street, sx / Math.sqrt(lengthSq), sz / Math.sqrt(lengthSq))) continue;
                const t = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / lengthSq));
                const d = Math.hypot(x - ax - sx * t, z - az - sz * t);
                if (d <= reach && (!best || d < best.distance)) {
                    const length = Math.sqrt(lengthSq);
                    best = { street, distance: d, dirX: sx / length, dirZ: sz / length };
                }
            }
        }
        return best;
    }

    // The name of the street you're standing on ('' if none / unnamed)
    nameAt(x: number, z: number): string {
        const hit = this.nearest(x, z, 8);
        return hit && hit.distance <= hit.street.width / 2 + 1.5 ? hit.street.name : '';
    }
}

// ---------- BUILDING THE STREETS ----------

// A street as points every SAMPLE metres, each with its sideways direction
function resample(points: Point[]): { x: number; z: number; rx: number; rz: number; d: number }[] {
    const out: { x: number; z: number; d: number }[] = [];
    let travelled = 0;
    for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1], [bx, bz] = points[i];
        const length = Math.hypot(bx - ax, bz - az);
        const steps = Math.max(1, Math.ceil(length / SAMPLE));
        for (let k = i === 1 ? 0 : 1; k <= steps; k++) {
            const t = k / steps;
            out.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, d: travelled + length * t });
        }
        travelled += length;
    }
    return out.map((p, i) => {
        const a = out[Math.max(0, i - 1)], b = out[Math.min(out.length - 1, i + 1)];
        const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz) || 1;
        // (right of the direction of travel)
        return { ...p, rx: -dz / length, rz: dx / length };
    });
}

// Glowing things (lanterns, fairy lights, the tree's lights)
function glowMaterial(color: pc.Color, strength: number): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuse = new pc.Color(0.1, 0.1, 0.1);
    m.diffuseVertexColor = true;
    m.emissive = color;
    m.emissiveIntensity = strength;
    m.useLighting = true;
    m.update();
    return m;
}

const LAMP_METAL: RGB = [28, 30, 30];
const BANK_SNOW: RGB = [250, 252, 255];
const BANK_FOOT: RGB = [214, 212, 210];     // (the foot of a bank by the road: splashed grey)
const TRODDEN: RGB = [212, 208, 204];

export class VillageStreets {
    readonly index: StreetIndex;
    private readonly squares: { square: Square; minX: number; maxX: number; minZ: number; maxZ: number }[];

    constructor(ground: ResortGround, macro: MacroMaps, streets: Street[], squares: Square[] = []) {
        this.index = new StreetIndex(streets);
        this.squares = squares.map(square => {
            const xs = square.outline.map(p => p[0]), zs = square.outline.map(p => p[1]);
            return { square, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
        });
        if (!streets.length) return;
        // (the meshes are built afterwards, a little at a time: buildMeshes)
        this.meshes = this.buildMeshes(ground, macro, streets);
    }

    // The streets' meshes, lamps and lights, built a street at a time after
    // the game has started (resortGame.ts runs it a few milliseconds a frame):
    // their names and layout (the index, the squares) are ready at once
    meshes: Generator<void> | null = null;

    private *buildMeshes(ground: ResortGround, macro: MacroMaps, streets: Street[]): Generator<void> {

        // footpaths: trodden snow
        const streetTextures = createStreetTexture();
        yield;
        const street = new pc.StandardMaterial();
        street.diffuseMap = streetTextures.color;
        street.diffuseVertexColor = true;
        street.normalMap = streetTextures.normal;
        street.bumpiness = 1;
        street.useMetalness = true;
        street.metalness = 0;
        street.gloss = 0.35;
        // (drawn just in front of the snow under it, so it never flickers)
        street.depthBias = -2;
        street.slopeDepthBias = -2;
        applyMountainLight(street, macro);
        street.update();

        // the squares: granite setts
        const paving = new pc.StandardMaterial();
        paving.diffuseMap = createPavingTexture();
        paving.diffuseVertexColor = true;
        paving.useMetalness = true;
        paving.metalness = 0;
        paving.gloss = 0.4;
        paving.depthBias = -2;
        paving.slopeDepthBias = -2;
        applyMountainLight(paving, macro);
        paving.update();
        // the streets: packed snow, worn through to wet asphalt in the ruts
        yield;
        const roadTextures = createRoadTextures();
        yield;
        const asphalt = new pc.StandardMaterial();
        asphalt.diffuseMap = roadTextures.color;
        asphalt.diffuseVertexColor = true;
        asphalt.normalMap = roadTextures.normal;
        asphalt.bumpiness = 1;
        asphalt.useMetalness = true;
        asphalt.metalness = 0;
        asphalt.glossMap = roadTextures.gloss;
        asphalt.glossMapChannel = 'r';
        asphalt.gloss = 0.75;
        asphalt.depthBias = -2;
        asphalt.slopeDepthBias = -2;
        applyMountainLight(asphalt, macro);
        asphalt.update();
        // kerbs and snow banks: just colours
        const banks = new pc.StandardMaterial();
        banks.diffuseVertexColor = true;
        banks.normalMap = createBankNormalMap();
        banks.bumpiness = 1.7;
        banks.useMetalness = true;
        banks.metalness = 0;
        banks.gloss = 0.25;
        banks.depthBias = -1;
        banks.slopeDepthBias = -1;
        applyMountainLight(banks, macro);
        banks.update();

        const plain = new pc.StandardMaterial();
        plain.diffuseVertexColor = true;
        plain.useMetalness = true;
        plain.metalness = 0.3;
        plain.gloss = 0.45;
        applyMountainLight(plain, macro);
        plain.update();
        const lanternGlass = glowMaterial(new pc.Color(1, 0.78, 0.45), 1.6);
        const fairyGlow = glowMaterial(new pc.Color(1, 0.86, 0.6), 2.2);
        // (by day the lanterns are off, the Christmas lights dim; after
        // dark both shine: nightLights.ts)
        glowsAtNight(lanternGlass, 0.12, 3.2);
        glowsAtNight(fairyGlow, 0.5, 2.8);

        // Groups of pieces, each drawn together
        const groups = new Map<string, { road: MeshBuilder; asphalt: MeshBuilder; paving: MeshBuilder; banks: MeshBuilder; metal: MeshBuilder; lantern: MeshBuilder; fairy: MeshBuilder }>();
        const groupAt = (x: number, z: number) => {
            const key = `${Math.floor(x / MESH_CELL)},${Math.floor(z / MESH_CELL)}`;
            let g = groups.get(key);
            if (!g) groups.set(key, g = { road: new MeshBuilder(), asphalt: new MeshBuilder(), paving: new MeshBuilder(), banks: new MeshBuilder(), metal: new MeshBuilder(), lantern: new MeshBuilder(), fairy: new MeshBuilder() });
            return g;
        };

        // Lamps keep apart from each other (where streets meet)
        const lamps: Point[] = [];
        const lampNear = (x: number, z: number, d: number) => lamps.some(([lx, lz]) => Math.hypot(lx - x, lz - z) < d);
        // (the drawn ground's height is slow to work out, and the strips ask
        // for the same points again and again: remembered, to the centimetre,
        // while the streets are built)
        const heights = new Map<number, number>();
        const height = (x: number, z: number) => {
            const key = Math.round(x * 100) * 4194304 + Math.round(z * 100);
            let h = heights.get(key);
            if (h === undefined) { h = ground.drawnHeight(x, z); heights.set(key, h); }
            return h;
        };
        const houseAt = (x: number, z: number, r: number) => findTreeCollision(x, z, r)?.name === 'house';

        // Where streets meet: kerbs and snow banks stop at the other
        // street's road (no snow wall across a junction). A street that
        // just carries on (the map splits streets into pieces) doesn't count.
        const isMain = (st: Street) => MAIN_KINDS.has(st.kind) && st.width >= 3.5;
        // (0 = inside another road: buried, 1 = clear of any)
        const openness = (x: number, z: number, self: Street, dx: number, dz: number) => {
            // (on a square: no snow bank across it)
            if (this.squareAt(x, z, 1.5)) return 0;
            // (a footpath joining leaves a gap in the bank too)
            const hit = this.index.nearest(x, z, 12, (st, ox, oz) => st !== self && st.width >= 1.5 && Math.abs(ox * dx + oz * dz) < 0.9);
            if (!hit) return 1;
            const t = Math.max(0, Math.min(1, (hit.distance - hit.street.width / 2 - 0.1) / 1.4));
            return t * t * (3 - 2 * t);
        };
        // Whether a spot is on another proper street's road (kerb to kerb)
        const onRoad = (x: number, z: number, self: Street) => {
            const hit = this.index.nearest(x, z, 8, st => st !== self && isMain(st));
            return !!hit && hit.distance < hit.street.width / 2 - 0.1;
        };
        // At a junction, the bigger street's road shows on top: wider, or
        // as wide and longer (the through street, not the side lane)
        const lengthOf = new Map(streets.map(st => [st, st.points.reduce((sum, p, i) => i ? sum + Math.hypot(p[0] - st.points[i - 1][0], p[1] - st.points[i - 1][1]) : 0, 0)]));
        const bigger = (a: Street, b: Street) => a.width !== b.width ? a.width > b.width : lengthOf.get(a)! > lengthOf.get(b)!;
        const underBigger = (x: number, z: number, self: Street) => {
            const hit = this.index.nearest(x, z, 8, st => st !== self && st.name !== self.name && isMain(st) && bigger(st, self));
            return !!hit && hit.distance < hit.street.width / 2 - 0.1;
        };
        // At a corner (two streets' ends meeting at an angle) each road
        // runs on a little past the corner, filling the gap on the outside
        const ends = new Map<string, { street: Street; dx: number; dz: number }[]>();
        const endKey = ([x, z]: Point) => `${Math.round(x / 3)},${Math.round(z / 3)}`;
        const outward = (st: Street, start: boolean): [number, number] => {
            const n = st.points.length;
            const [ax, az] = start ? st.points[0] : st.points[n - 1];
            const [bx, bz] = start ? st.points[1] : st.points[n - 2];
            const l = Math.hypot(ax - bx, az - bz) || 1;
            return [(ax - bx) / l, (az - bz) / l];
        };
        for (const st of streets) {
            if (!isMain(st)) continue;
            for (const start of [true, false]) {
                const key = endKey(start ? st.points[0] : st.points[st.points.length - 1]);
                const [dx, dz] = outward(st, start);
                const list = ends.get(key);
                if (list) list.push({ street: st, dx, dz }); else ends.set(key, [{ street: st, dx, dz }]);
            }
        }
        const runOn = (st: Street, start: boolean) => {
            const [dx, dz] = outward(st, start);
            let extra = 0;
            for (const o of ends.get(endKey(start ? st.points[0] : st.points[st.points.length - 1])) ?? []) {
                if (o.street === st) continue;
                // (straight on: the two point opposite ways)
                if (dx * o.dx + dz * o.dz < -0.94) continue;
                extra = Math.max(extra, Math.min(6, o.street.width / 2 - 0.15));
            }
            return extra;
        };

        for (const s of streets) {
            const samples = resample(s.points);
            if (samples.length < 2) continue;
            const main = MAIN_KINDS.has(s.kind) && s.width >= 3.5;
            const hw = s.width / 2;
            const mid = samples[Math.floor(samples.length / 2)];
            const g = groupAt(mid.x, mid.z);

            // (rank: wider streets drawn a hair above narrower ones where
            // they cross, and streets of the same width not exactly level)
            const rank = Math.min(0.03, s.width * 0.003) + (streets.indexOf(s) % 7) * 0.002;
            if (main) {
                // the road: kerb to kerb, its picture running along it
                const road = hw - 0.15;
                const across = 4;
                const paved = samples.slice();
                const before = runOn(s, true), after = runOn(s, false);
                if (before > 0.3) {
                    const p = samples[0];
                    paved.unshift({ ...p, x: p.x - p.rz * before, z: p.z + p.rx * before, d: p.d - before });
                }
                if (after > 0.3) {
                    const p = samples[samples.length - 1];
                    paved.push({ ...p, x: p.x + p.rz * after, z: p.z - p.rx * after, d: p.d + after });
                }
                // (the ground's heights first, a few rows at a time: they're the slow part)
                for (let r = 0; r < paved.length; r++) {
                    const p = paved[r];
                    for (let c = 0; c <= across; c++) { const off = -road + (2 * road * c) / across; height(p.x + p.rx * off, p.z + p.rz * off); }
                    if (r % 6 === 5) yield;
                }
                g.asphalt.addSurface(paved.length - 1, across, (r, c) => {
                    const p = paved[r];
                    const off = -road + (2 * road * c) / across;
                    const x = p.x + p.rx * off, z = p.z + p.rz * off;
                    // (where it overlaps a bigger street at a junction, it
                    // dips just under that street's road: only one shows)
                    const under = underBigger(x, z, s) ? 0.05 : 0;
                    return [x, height(x, z) + 0.09 + rank - under, z];
                }, {
                    color: () => [255, 255, 255],
                    uv: (r, c) => [c / across, paved[r].d / ROAD_REPEAT],
                    facing: [0, 1, 0]
                });
                // granite kerbs, then the ploughed snow piled behind them
                const KERB: RGB = [150, 150, 146];
                const edge: [number, number, RGB][] = [
                    [road, 0.06, KERB], [road + 0.02, 0.18, KERB], [hw + 0.08, 0.18, KERB],
                    [hw + 0.12, 0.22, BANK_FOOT], [hw + 0.45, 0.38, BANK_SNOW], [hw + 0.85, 0.3, BANK_SNOW], [hw + 1.3, 0, BANK_SNOW]
                ];
                // (heaped unevenly along the street: higher and wider here, lower there)
                const seed = (streets.indexOf(s) * 7.31) % 6.28;
                const heap = (d: number, sideSign: number) => {
                    const t = d + sideSign * 37 + seed * 11;
                    return 0.72 + 0.28 * Math.sin(t * 0.43 + seed) + 0.18 * Math.sin(t * 1.13 + seed * 2) + 0.1 * Math.sin(t * 2.7);
                };
                // (the banks fade out at a street's dead end)
                const total = samples[samples.length - 1].d;
                // (only at an end where no other street carries on: where
                // one does, the banks run on into its banks)
                const joined = (start: boolean) => (ends.get(endKey(start ? s.points[0] : s.points[s.points.length - 1])) ?? []).some(o => o.street !== s);
                const fadeStart = !joined(true), fadeEnd = !joined(false);
                const fade = (d: number) => {
                    const t = Math.max(0, Math.min(1, (Math.min(fadeStart ? d : Infinity, fadeEnd ? total - d : Infinity) - hw - 1) / 4));
                    return t * t * (3 - 2 * t);
                };
                for (const sideSign of [1, -1]) {
                    // (how open each point of this side is: worked out once per row)
                    const open = samples.map(p => Math.min(
                        openness(p.x + p.rx * road * sideSign, p.z + p.rz * road * sideSign, s, p.rz, -p.rx),
                        openness(p.x + p.rx * (hw + 0.6) * sideSign, p.z + p.rz * (hw + 0.6) * sideSign, s, p.rz, -p.rx)));
                    yield;
                    g.banks.addSurface(samples.length - 1, edge.length - 1, (r, c) => {
                        const p = samples[r];
                        const [rawOff, rawUp] = edge[c];
                        // (the snow, not the kerb, heaps up and spreads out unevenly)
                        const k = c >= 4 ? heap(p.d, sideSign) : 1;
                        const off = c >= 4 ? hw + 0.12 + (rawOff - hw - 0.12) * (0.75 + 0.35 * k) : rawOff;
                        const x = p.x + p.rx * off * sideSign, z = p.z + p.rz * off * sideSign;
                        // (this very point lying on another street's road, at a
                        // tight junction: sunk too, whatever the rest of the row does)
                        const o = Math.min(open[r], onRoad(x, z, s) ? 0 : 1);
                        const up = (c >= 3 ? rawUp * k * fade(p.d) : rawUp * (0.3 + 0.7 * fade(p.d))) * o;
                        // (at a junction: sunk out of sight under the other road)
                        return [x, height(x, z) + up + 0.02 + rank - (1 - o) * 0.12, z];
                    }, {
                        color: (_r, c) => edge[c][2],
                        // (the bump picture: along the street, and up and over the bank)
                        uv: (r, c) => [samples[r].d / 2, (edge[c][0] - hw + edge[c][1]) / 2 * sideSign],
                        facing: [0, 1, 0]
                    });
                }
            }
            // footpaths: a trodden path through the snow, darker in the middle.
            // Where one crosses a piste, the groomed snow lies over it: it
            // dips out of sight at the edge and comes up again on the far side
            const section: [number, number, RGB][] = [[-hw, 0.04, BANK_SNOW], [-hw * 0.4, 0.05, TRODDEN], [hw * 0.4, 0.05, TRODDEN], [hw, 0.04, BANK_SNOW]];
            const buried = main ? [] : samples.map(p => [0, -hw - 0.5, hw + 0.5].some(off => {
                const hit = ground.pisteHit(p.x + p.rx * off, p.z + p.rz * off);
                return !!hit && hit.shape.groomed && hit.coverage > 0.05;
            }));
            for (let from = 0; !main && from < samples.length; from++) {
                if (buried[from]) continue;
                let to = from;
                while (to + 1 < samples.length && !buried[to + 1]) to++;
                const first = Math.max(0, from - 1), last = Math.min(samples.length - 1, to + 1);
                const piece = samples.slice(first, last + 1);
                // (a scrap between two pistes isn't worth showing)
                const scrap = (first < from || last > to) && (to - from) * SAMPLE < SHORTEST_PATH;
                from = to;
                if (scrap || piece.length < 2) continue;
                for (let r = 0; r < piece.length; r++) {
                    const p = piece[r];
                    for (const [off] of section) height(p.x + p.rx * off, p.z + p.rz * off);
                    if (r % 12 === 11) yield;
                }
                g.road.addSurface(piece.length - 1, section.length - 1, (r, c) => {
                    const p = piece[r];
                    const [off, up] = section[c];
                    const x = p.x + p.rx * off, z = p.z + p.rz * off;
                    return [x, height(x, z) + (buried[first + r] ? -0.3 : up) + 0.02, z];      // (under the roads where they cross)
                }, {
                    color: (_r, c) => section[c][2],
                    uv: (r, c) => {
                        const p = piece[r];
                        const off = section[c][0];
                        return [(p.x + p.rx * off) / 3, (p.z + p.rz * off) / 3];
                    },
                    facing: [0, 1, 0]
                });
            }

            if (!main) continue;
            // Lanterns: every LAMP_SPACING metres, alternating sides, on
            // the snow bank (not inside a house, not right by another)
            let along = 0, side = 1;
            for (let i = 1; i < samples.length; i++) {
                along += SAMPLE;
                if (along < LAMP_SPACING) continue;
                const p = samples[i];
                const x = p.x + p.rx * (hw + 0.05) * side, z = p.z + p.rz * (hw + 0.05) * side;
                if (houseAt(x, z, 0.6) || lampNear(x, z, 14)) continue;
                along = 0;
                lamps.push([x, z]);
                addLamp(g.metal, g.lantern, x, height(x, z), z, -side * p.rx, -side * p.rz);
                side = -side;
            }

            // Fairy lights across the street where houses stand on both
            // sides to tie them to (the busy pedestrian streets)
            if (s.kind !== 'pedestrian' || !s.name) continue;
            along = LIGHTS_SPACING / 2;
            for (let i = 1; i < samples.length; i++) {
                along += SAMPLE;
                if (along < LIGHTS_SPACING) continue;
                const p = samples[i];
                const reach = hw + 2.5;
                if (!houseAt(p.x + p.rx * reach, p.z + p.rz * reach, 1) || !houseAt(p.x - p.rx * reach, p.z - p.rz * reach, 1)) continue;
                along = 0;
                const y = height(p.x, p.z) + 5.6;
                const ax = p.x - p.rx * (hw + 0.6), az = p.z - p.rz * (hw + 0.6);
                const bx = p.x + p.rx * (hw + 0.6), bz = p.z + p.rz * (hw + 0.6);
                addFairyLights(g.metal, g.fairy, [ax, y, az], [bx, y, bz], 0.55);
            }
            yield;          // (a street at a time: the game carries on in between)
        }

        // The squares: paved and cleared like the streets, from edge to edge
        for (const { square, minX, maxX, minZ, maxZ } of this.squares) {
            const g = groupAt((minX + maxX) / 2, (minZ + maxZ) / 2);
            const CELL = 1;
            for (let z = Math.floor(minZ); z < maxZ; z += CELL) {
                // (runs of cells inside it along each row, one strip each)
                let start = -1;
                for (let x = Math.floor(minX); x <= maxX + CELL; x += CELL) {
                    const inside = x <= maxX && insidePolygon([x + CELL / 2, z + CELL / 2], square.outline);
                    if (inside && start < 0) start = x;
                    if (!inside && start >= 0) {
                        const x0 = start, cells = Math.round((x - start) / CELL);
                        g.paving.addSurface(1, cells, (r, c) => {
                            const px = x0 + c * CELL, pz = z + r * CELL;
                            return [px, height(px, pz) + 0.12, pz];
                        }, { color: () => [255, 255, 255], uv: (r, c) => [(x0 + c * CELL) / 4, (z + r * CELL) / 4], facing: [0, 1, 0] });
                        start = -1;
                    }
                }
            }
        }
        yield;

        const root = new pc.Entity('Village streets');
        app.root.addChild(root);
        // (how far away each kind is still worth drawing: see drawOnlyWhenSeen)
        const add = (builder: MeshBuilder, material: pc.Material, shadows: boolean, name: string, within?: number) => {
            if (builder.vertexCount === 0) return;
            const e = new pc.Entity(name);
            e.addComponent('render', {
                meshInstances: [new pc.MeshInstance(builder.toMesh(app.graphicsDevice), material)],
                castShadows: shadows,
                receiveShadows: true
            });
            root.addChild(e);
            drawOnlyWhenSeen(e, within);
        };
        for (const g of groups.values()) {
            add(g.road, street, false, 'Footpath', 900);
            add(g.asphalt, asphalt, false, 'Street', 1600);
            add(g.paving, paving, false, 'Square', 1600);
            add(g.banks, banks, false, 'Kerbs and snow banks', 450);
            add(g.metal, plain, true, 'Street lamps', 600);
            add(g.lantern, lanternGlass, false, 'Lanterns', 1000);
            add(g.fairy, fairyGlow, false, 'Fairy lights', 1000);
        }
        // their light on the snow after dark (the glass is 3.6 m up)
        setLampPositions(lamps.map(([x, z]) => [x, height(x, z) + 3.55, z]));
        console.log(`ALPINE: ${streets.length} streets, ${this.squares.length} squares, ${lamps.length} street lamps`);
    }

    // The square at a spot (with `margin` metres round it), or null
    squareAt(x: number, z: number, margin = 0): Square | null {
        for (const s of this.squares) {
            if (x < s.minX - margin || x > s.maxX + margin || z < s.minZ - margin || z > s.maxZ + margin) continue;
            if (insidePolygon([x, z], s.square.outline)) return s.square;
            if (margin > 0) {
                for (const [dx, dz] of [[margin, 0], [-margin, 0], [0, margin], [0, -margin]]) {
                    if (insidePolygon([x + dx, z + dz], s.square.outline)) return s.square;
                }
            }
        }
        return null;
    }

    // The name of the street or square here ('' if none)
    nameAt(x: number, z: number): string {
        return this.squareAt(x, z)?.name || this.index.nameAt(x, z);
    }
}

// ---------- LAMPS AND LIGHTS ----------

// An old-style lantern on a black iron post, facing the street (fx, fz)
function addLamp(metal: MeshBuilder, glass: MeshBuilder, x: number, y: number, z: number, fx: number, fz: number) {
    const at = (up: number, out = 0): Vec3Tuple => [x + fx * out, y + up, z + fz * out];
    // the post: a wider foot, a slim shaft, a collar
    metal.addBeam(at(-0.2), at(0.35), 0.11, LAMP_METAL, 8);
    metal.addBeam(at(0.35), at(3.3), 0.05, LAMP_METAL, 8);
    metal.addBeam(at(1.0), at(1.08), 0.07, LAMP_METAL, 8);
    metal.addBeam(at(3.3), at(3.36), 0.09, LAMP_METAL, 8);
    // the lantern: glass between a base and a pointed roof
    glass.addRoundedBox(at(3.62), [0.28, 0.42, 0.28], 0.05, [255, 240, 210]);
    metal.addRoundedBox(at(3.39), [0.34, 0.05, 0.34], 0.2, LAMP_METAL);
    metal.addLoft([
        { y: y + 3.84, w: 0.22, d: 0.22 }, { y: y + 3.98, w: 0.1, d: 0.1 }, { y: y + 4.08, w: 0.02, d: 0.02 }
    ].map(r => ({ ...r, x, z })), { sides: 4, steps: 1, color: () => LAMP_METAL });
    // snow on the lantern's roof
    metal.addEllipsoid(at(3.9), [0.15, 0.05, 0.15], { sides: 8, stacks: 4, to: Math.PI / 2, color: BANK_SNOW });
}

// A string of bulbs hanging between two points, sagging in the middle
function addFairyLights(wire: MeshBuilder, bulbs: MeshBuilder, a: Vec3Tuple, b: Vec3Tuple, sag: number) {
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const count = Math.max(4, Math.round(length / 0.4));
    let last: Vec3Tuple | null = null;
    for (let k = 0; k <= count; k++) {
        const t = k / count;
        const p: Vec3Tuple = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
        if (last) wire.addBeam(last, p, 0.008, [20, 20, 20], 3);
        if (k > 0 && k < count) bulbs.addEllipsoid([p[0], p[1] - 0.05, p[2]], [0.035, 0.045, 0.035], { sides: 5, stacks: 3, color: [255, 236, 190] });
        last = p;
    }
}

// ---------- THE STATION SQUARE AT CHRISTMAS ----------
// A tall spruce with warm lights and a star, and the "Lumi" crystals
// (glowing octahedrons in blue, violet and orange) around it.

export function addChristmasSquare(ground: ResortGround, macro: MacroMaps, centre: Point) {
    const [x, z] = centre;
    const y = ground.drawnHeight(x, z);
    const tree = new MeshBuilder();
    const lights = new MeshBuilder();
    const random = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

    // trunk and a little fence round the foot
    tree.addBeam([x, y - 0.2, z], [x, y + 2, z], 0.25, [70, 50, 35], 10);
    for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2, b = ((k + 1) / 12) * Math.PI * 2;
        tree.addBeam([x + Math.cos(a) * 2.6, y + 0.55, z + Math.sin(a) * 2.6], [x + Math.cos(b) * 2.6, y + 0.55, z + Math.sin(b) * 2.6], 0.05, [90, 62, 40], 5);
        tree.addBeam([x + Math.cos(a) * 2.6, y, z + Math.sin(a) * 2.6], [x + Math.cos(a) * 2.6, y + 0.7, z + Math.sin(a) * 2.6], 0.06, [90, 62, 40], 5);
    }
    // the spruce: layers of drooping branches, each snow-dusted on top
    const top = 11, layers = 9;
    for (let i = 0; i < layers; i++) {
        const t = i / layers;
        const base = y + 1.6 + t * (top - 2.2);
        const radius = 2.4 * (1 - t) + 0.35;
        const h = (top - 1.6) / layers * 1.6;
        tree.addLoft([
            { x, z, y: base, w: radius, d: radius },
            { x, z, y: base + h * 0.25, w: radius * 0.8, d: radius * 0.8 },
            { x, z, y: base + h, w: 0.05, d: 0.05 }
        ], { sides: 14, steps: 2, color: (along) => along < 0.3 ? [24, 52, 34] : [32, 66, 42] });
        // snow on the upper side of each layer
        tree.addLoft([
            { x, z, y: base + h * 0.3, w: radius * 0.72, d: radius * 0.72 },
            { x, z, y: base + h * 0.62, w: radius * 0.35, d: radius * 0.35 }
        ], { sides: 14, steps: 1, color: () => [236, 240, 246], open: 'both' });
        // lights round the layer's edge
        for (let k = 0; k < 16 - i; k++) {
            const a = random() * Math.PI * 2, r = radius * (0.85 + random() * 0.1);
            const by = base + h * 0.1 + random() * 0.2;
            lights.addEllipsoid([x + Math.cos(a) * r, by, z + Math.sin(a) * r], [0.06, 0.07, 0.06], { sides: 5, stacks: 3, color: [255, 236, 190] });
        }
    }
    // the star
    const star = new MeshBuilder();
    star.addLoft([
        { x, z, y: y + top - 0.1, w: 0.02, d: 0.02 },
        { x, z, y: y + top + 0.35, w: 0.32, d: 0.32 },
        { x, z, y: y + top + 0.8, w: 0.02, d: 0.02 }
    ], { sides: 5, steps: 1, power: 0.4, color: () => [255, 210, 110] });

    // Lumi crystals round the square, on low snowy plinths
    const crystals = new Map<string, MeshBuilder>();
    const crystalColors: [string, pc.Color][] = [['blue', new pc.Color(0.25, 0.55, 1)], ['violet', new pc.Color(0.6, 0.3, 1)], ['orange', new pc.Color(1, 0.55, 0.15)]];
    for (const [name] of crystalColors) crystals.set(name, new MeshBuilder());
    for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2 + 0.3;
        const r = 7 + random() * 2.5;
        const cx = x + Math.cos(a) * r, cz = z + Math.sin(a) * r;
        if (findTreeCollision(cx, cz, 1)?.name === 'house') continue;
        const cy = ground.drawnHeight(cx, cz);
        const size = 0.8 + random() * 0.6;
        tree.addRoundedBox([cx, cy + 0.2, cz], [1.0, 0.5, 1.0], 0.3, [215, 218, 224]);
        crystals.get(crystalColors[k % 3][0])!.addLoft([
            { x: cx, z: cz, y: cy + 0.45, w: 0.02, d: 0.02 },
            { x: cx, z: cz, y: cy + 0.45 + size * 0.55, w: size * 0.42, d: size * 0.42 },
            { x: cx, z: cz, y: cy + 0.45 + size * 1.5, w: 0.02, d: 0.02 }
        ], { sides: 4, steps: 1, power: 1, color: () => [255, 255, 255] });
    }

    const plain = new pc.StandardMaterial();
    plain.diffuseVertexColor = true;
    plain.gloss = 0.2;
    applyMountainLight(plain, macro);
    plain.update();
    const root = new pc.Entity('Christmas tree');
    const add = (builder: MeshBuilder, material: pc.Material, shadows: boolean) => {
        if (builder.vertexCount === 0) return;
        const e = new pc.Entity();
        e.addComponent('render', {
            meshInstances: [new pc.MeshInstance(builder.toMesh(app.graphicsDevice), material)],
            castShadows: shadows, receiveShadows: true
        });
        root.addChild(e);
    };
    add(tree, plain, true);
    add(lights, glowMaterial(new pc.Color(1, 0.8, 0.5), 2.5), false);
    add(star, glowMaterial(new pc.Color(1, 0.75, 0.3), 2), false);
    for (const [name, color] of crystalColors) {
        const m = glowMaterial(color, 1.4);
        m.opacity = 0.85;
        m.blendType = pc.BLEND_NORMAL;
        m.update();
        add(crystals.get(name)!, m, false);
    }
    app.root.addChild(root);
}
