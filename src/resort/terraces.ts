import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { settings } from '../settings';
import { clockMinutes } from '../dayClock';
import { weatherAt } from '../weatherCycle';
import { addObstacle } from '../world/obstacles';
import { buildRiders } from './resortSkiers.ts';
import { peopleMaterial } from './people.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// RESTAURANT TERRACES
// Each mountain restaurant has its terrace on the sunny side: wooden
// tables with benches on the snow, a couple of parasols, and the skis
// of the people eating stuck upright in the snow beside it. How full it
// is follows the day, as on a real mountain: a few for a coffee in the
// morning, packed at lunch (12–14), some for a drink after skiing, empty
// at night, and few in bad weather.
// Built only for the restaurants near you (the people are detailed).
// --------------------------------------------------

const BUILD_WITHIN = 300;       // metres: built (and drawn) this close
const FORGET_BEYOND = 450;      // metres: thrown away this far
const TABLE_ROWS = 2;
const TABLES_PER_ROW = 3;
const TABLE_GAP = 3.2;          // metres between tables (along the row)
const ROW_GAP = 3.4;            // metres between rows
const OUT = 7;                  // metres out from the building's edge to the terrace's middle
const LEVELS = [0.25, 0.55, 1]; // share of the seats taken: a few, half, full

const WOOD: RGB = [120, 82, 50];
const WOOD_DARK: RGB = [88, 60, 38];
const PARASOLS: RGB[] = [[200, 40, 35], [235, 228, 210], [40, 70, 120]];
const SKI_COLOURS: RGB[] = [[200, 30, 25], [25, 70, 160], [235, 235, 230], [30, 30, 32], [240, 150, 20], [20, 120, 95], [230, 200, 40]];

interface Seat { x: number; y: number; z: number; heading: number }

interface Terrace {
    name: string;
    x: number; z: number;       // the middle
    heading: number;            // degrees: the way out from the building (rows go across it)
    entity: pc.Entity | null;   // tables, benches, parasols
    people: (pc.Entity | null)[];               // one per level, made when it's first wanted (one shown at a time)
    makePeople: ((level: number) => pc.Entity) | null;
    level: number;              // shown: -1 none
}

export class Terraces {
    private readonly ground: ResortGround;
    private readonly list: Terrace[] = [];
    private checkIn = 0;

    constructor(ground: ResortGround, restaurants: { name: string; x: number; z: number }[], keepClear: (x: number, z: number) => boolean) {
        this.ground = ground;
        this.setOut = this.settingOut(restaurants, keepClear);
    }

    // Finds each restaurant's terrace a place, one at a time: run by resortGame.ts
    readonly setOut: Generator<void>;

    private *settingOut(restaurants: { name: string; x: number; z: number }[], keepClear: (x: number, z: number) => boolean): Generator<void> {
        const ground = this.ground;
        // the buildings: their middles and sizes
        const buildings = ground.resort.buildings.map(b => {
            let x = 0, z = 0;
            for (const p of b.outline) { x += p[0]; z += p[1]; }
            x /= b.outline.length; z /= b.outline.length;
            let r = 0;
            for (const p of b.outline) r = Math.max(r, Math.hypot(p[0] - x, p[1] - z));
            return { x, z, r };
        });
        for (const r of restaurants) {
            yield;
            const spot = this.findSpot(r.x, r.z, buildings, keepClear);
            if (!spot) continue;
            const terrace: Terrace = { name: r.name, x: spot.x, z: spot.z, heading: spot.heading, entity: null, people: [], makePeople: null, level: -1 };
            this.list.push(terrace);
            // (the tables are solid)
            for (const t of this.tables(terrace)) addObstacle(t.x, t.z, 0.9, 'A TABLE');
        }
        console.log(`ALPINE: ${this.list.length} restaurant terraces`);
    }

    // The sunny side of the restaurant's building (south first), on fairly
    // flat snow, clear of other buildings, lifts and the pistes
    private findSpot(x: number, z: number, buildings: { x: number; z: number; r: number }[], keepClear: (x: number, z: number) => boolean) {
        let home = { x, z, r: 6 }, best = 30;
        for (const b of buildings) {
            const d = Math.hypot(b.x - x, b.z - z) - b.r;
            if (d < best) { best = d; home = b; }
        }
        const halfW = (TABLES_PER_ROW * TABLE_GAP) / 2 + 1, halfD = (TABLE_ROWS * ROW_GAP) / 2 + 1;
        let fallback: { x: number; z: number; heading: number; steep: number } | null = null;
        for (const turn of [0, 30, -30, 60, -60, 90, -90, 135, -135, 180]) {
            const a = turn * Math.PI / 180;                 // (0 = south, +z)
            const dx = Math.sin(a), dz = Math.cos(a);
            const cx = home.x + dx * (home.r + OUT), cz = home.z + dz * (home.r + OUT);
            // its corners
            const corners: [number, number][] = [];
            for (const u of [-halfW, halfW]) for (const v of [-halfD, halfD]) {
                corners.push([cx + dz * u + dx * v, cz - dx * u + dz * v]);
            }
            const heights = corners.map(([px, pz]) => this.ground.surfaceHeight(px, pz));
            const steep = Math.max(...heights) - Math.min(...heights);
            const blocked = corners.some(([px, pz]) =>
                keepClear(px, pz) ||
                buildings.some(b => b !== home && Math.hypot(b.x - px, b.z - pz) < b.r + 2) ||
                Math.hypot(home.x - px, home.z - pz) < home.r + 1);
            if (blocked) continue;
            const onPiste = corners.some(([px, pz]) => this.ground.pisteHit(px, pz));
            if (!onPiste && steep < 2.5) return { x: cx, z: cz, heading: turn };
            if (!fallback || steep < fallback.steep) fallback = { x: cx, z: cz, heading: turn, steep };
        }
        return fallback && fallback.steep < 3.5 ? fallback : null;
    }

    // Where its tables stand (in the world), each facing across the rows
    private tables(t: Terrace): { x: number; z: number; lx: number; lz: number }[] {
        const a = t.heading * Math.PI / 180;
        const dx = Math.sin(a), dz = Math.cos(a);
        const out: { x: number; z: number; lx: number; lz: number }[] = [];
        for (let row = 0; row < TABLE_ROWS; row++) {
            for (let k = 0; k < TABLES_PER_ROW; k++) {
                const u = (k - (TABLES_PER_ROW - 1) / 2) * TABLE_GAP;      // across
                const v = (row - (TABLE_ROWS - 1) / 2) * ROW_GAP;          // out from the building
                // (local: x across, z out)
                out.push({ x: t.x + dz * u + dx * v, z: t.z - dx * u + dz * v, lx: u, lz: v });
            }
        }
        return out;
    }

    // Everything near here is built (the start screen has it ready: resortGame.ts)
    ready(camera: pc.Vec3): boolean {
        return this.list.every(t => t.entity || Math.hypot(t.x - camera.x, t.z - camera.z) >= BUILD_WITHIN);
    }

    update(dt: number, camera: pc.Vec3) {
        this.checkIn -= dt;
        if (this.checkIn > 0) return;
        this.checkIn = 1;
        const want = this.wanted();
        let made = false;
        for (const t of this.list) {
            const d = Math.hypot(t.x - camera.x, t.z - camera.z);
            if (d > FORGET_BEYOND && t.entity) this.forget(t);
            // (one at a time: several at once made the game stop for a moment)
            if (d < BUILD_WITHIN && !t.entity) {
                if (made) { this.checkIn = 0; continue; }
                made = true;
                this.build(t);
            }
            if (!t.entity) continue;
            if (want !== t.level) {
                if (want >= 0 && !t.people[want]) t.people[want] = t.makePeople!(want);
                t.people.forEach((p, i) => { if (p) p.enabled = i === want; });
                t.level = want;
            }
        }
    }

    // How full the terraces are now: -1 empty, else a level
    private wanted(): number {
        if (settings.npcs <= 0) return -1;
        const h = clockMinutes() / 60;
        let crowd = 0;
        if (h >= 9.5 && h < 11) crowd = 0.2;                        // a coffee
        else if (h >= 11 && h < 11.75) crowd = 0.2 + (h - 11) / 0.75 * 0.8;
        else if (h >= 11.75 && h < 14) crowd = 1;                    // lunch
        else if (h >= 14 && h < 15) crowd = 0.55;
        else if (h >= 15 && h < 16.75) crowd = 0.4;                  // a drink after skiing
        else if (h >= 16.75 && h < 17.5) crowd = 0.15;
        const weather = weatherAt();
        crowd *= weather === 'clear' ? 1 : weather === 'cloudy' ? 0.7 : weather === 'snowing' ? 0.25 : 0;
        if (crowd < 0.1) return -1;
        return crowd < 0.35 ? 0 : crowd < 0.75 ? 1 : 2;
    }

    private build(t: Terrace) {
        const device = app.graphicsDevice;
        const ground = this.ground;
        const baseY = ground.surfaceHeight(t.x, t.z) + ground.drawnLift(t.x, t.z);
        const root = new pc.Entity(`${t.name} terrace`);
        root.setPosition(t.x, baseY, t.z);
        root.setEulerAngles(0, t.heading, 0);
        app.root.addChild(root);
        // (local: x across, z out from the building, y up from the middle's snow)
        const a = t.heading * Math.PI / 180;
        const dx = Math.sin(a), dz = Math.cos(a);
        const heightAt = (lx: number, lz: number) => {
            const x = t.x + dz * lx + dx * lz, z = t.z - dx * lx + dz * lz;
            return ground.surfaceHeight(x, z) + ground.drawnLift(x, z) - baseY;
        };
        // In the entity's turned space local +x is (cos h, -sin h) and
        // local +z is (sin h, cos h): the same as `tables` uses

        const m = new MeshBuilder();
        const seats: Seat[] = [];
        for (const table of this.tables(t)) {
            const { lx, lz } = table;
            const y = heightAt(lx, lz);
            // a long wooden table across the row, a bench on each side
            m.addRoundedBox([lx, y + 0.74, lz], [1.9, 0.06, 0.75], 0.3, WOOD);
            for (const end of [-0.75, 0.75]) {
                m.addRoundedBox([lx + end, y + 0.36, lz], [0.08, 0.72, 0.6], 0.3, WOOD_DARK);      // legs
            }
            for (const side of [-1, 1]) {
                const bz = lz + side * 0.62;
                m.addRoundedBox([lx, y + 0.43, bz], [1.9, 0.05, 0.3], 0.3, WOOD);
                for (const end of [-0.75, 0.75]) m.addRoundedBox([lx + end, y + 0.2, bz], [0.06, 0.42, 0.22], 0.3, WOOD_DARK);
                // three to a bench, facing the table
                for (const sx of [-0.6, 0, 0.6]) seats.push({ x: lx + sx, y: y + 0.455, z: bz + side * 0.05, heading: side > 0 ? 180 : 0 });
            }
        }
        // two parasols over the middle tables
        for (let i = 0; i < TABLE_ROWS; i++) {
            const lz = (i - (TABLE_ROWS - 1) / 2) * ROW_GAP;
            const y = heightAt(0, lz);
            const colour = PARASOLS[(t.name.length + i) % PARASOLS.length];
            m.addBeam([0, y, lz], [0, y + 2.5, lz], 0.03, [200, 200, 200], 6);
            m.addLoft([
                { y: y + 2.05, z: lz, w: 1.6, d: 1.6 },
                { y: y + 2.35, z: lz, w: 0.9, d: 0.9 },
                { y: y + 2.55, z: lz, w: 0.05, d: 0.05 }
            ], { sides: 8, steps: 1, color: () => colour, open: 'start' });
            // (underneath too)
            m.addLoft([
                { y: y + 2.54, z: lz, w: 0.05, d: 0.05 },
                { y: y + 2.34, z: lz, w: 0.9, d: 0.9 },
                { y: y + 2.04, z: lz, w: 1.6, d: 1.6 }
            ], { sides: 8, steps: 1, color: () => colour, open: 'end' });
        }
        const tables = new pc.Entity('tables');
        tables.addComponent('render', {
            meshInstances: [new pc.MeshInstance(m.toMesh(device), vertexColorMaterial)],
            castShadows: true, receiveShadows: true
        });
        root.addChild(tables);

        // the people at a few, half or all of the seats, and their skis in
        // the snow at the outer edge (a fixed mix for each restaurant)
        const seed = t.name.length * 97 + Math.round(t.x);
        let n = seed;
        const random = () => { n = (n * 16807) % 2147483647; if (n <= 0) n += 2147483646; return (n - 1) / 2147483646; };
        const order = seats.map(s => ({ s, k: random() })).sort((p, q) => p.k - q.k).map(p => p.s);
        const edge = (TABLE_ROWS / 2) * ROW_GAP + 1.4;
        t.people = LEVELS.map(() => null);
        t.makePeople = level => {
            const share = LEVELS[level];
            n = seed + level * 7919 + 1;
            const sat = order.slice(0, Math.max(1, Math.round(order.length * share)));
            const people = buildRiders(sat, true, level * 13 + t.name.length);
            // their skis stuck upright in the snow, in rows as wide as the
            // terrace (a little untidy), poles beside
            const perRow = 18;
            for (let i = 0; i < sat.length; i++) {
                const row = Math.floor(i / perRow), inRow = Math.min(perRow, sat.length - row * perRow);
                const lx = (i % perRow - (inRow - 1) / 2) * 0.5 + (random() - 0.5) * 0.15;
                const lz = edge + row * 0.7 + (random() - 0.5) * 0.2;
                const y = heightAt(lx, lz);
                const colour = SKI_COLOURS[Math.floor(random() * SKI_COLOURS.length)];
                const lean = (random() - 0.5) * 0.12;
                for (const side of [-0.05, 0.05]) {
                    people.addBeam([lx + side, y - 0.25, lz], [lx + side + lean, y + 1.45, lz - 0.08], 0.035, colour, 4);
                }
                people.addBeam([lx + 0.18, y - 0.2, lz + 0.1], [lx + 0.2 + lean, y + 1.15, lz + 0.02], 0.009, [60, 62, 66], 4);
            }
            const entity = new pc.Entity(`people ${level}`);
            entity.addComponent('render', {
                meshInstances: [new pc.MeshInstance(people.toMesh(device), peopleMaterial)],
                castShadows: true, receiveShadows: true
            });
            entity.enabled = false;
            root.addChild(entity);
            return entity;
        };
        t.entity = root;
        t.level = -1;
    }

    private forget(t: Terrace) {
        t.entity!.findComponents('render').forEach(r => (r as pc.RenderComponent).meshInstances.forEach(mi => mi.mesh?.destroy()));
        t.entity!.destroy();
        t.entity = null;
        t.people = [];
        t.makePeople = null;
        t.level = -1;
    }

    // For tests
    get all(): Terrace[] {
        return this.list;
    }
}
