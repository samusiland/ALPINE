import { isOpen, lockedText } from '../unlocks';
import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen } from '../menu';
import { showTrick } from '../hud';
import { canvasTexture } from '../liftTextures';
import { earn, formatChf } from '../career';
import { applyMountainLight } from './terrainMaterial.ts';
import { RaceFans } from './raceFans.ts';
import { glowsAtNight, nightLightsOn } from './nightLights.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { Person } from './resortSkiers.ts';
import type { ResortGround } from './resortGround.ts';
import { offerChallenge, type Challenge as FriendChallenge } from '../challengeLink';
import type { Point } from './types.ts';

// --------------------------------------------------
// THE SKI JUMP (an event hill at Sunnegga)
// Not a permanent part of Zermatt: a temporary competition hill, as
// resorts build for a jumping event. A scaffold in-run on the open slope
// east of Sunnegga, beside the Leisee, and a landing hill built up of
// snow on the natural slope below it:
//   IN-RUN       wooden track on a steel scaffold, 35° steep, a curve
//                and the take-off table (10° down); tracks keep you
//                straight. A start platform and bench at the top.
//   LANDING HILL shaped round a jumper's real flight (worked out below
//                with the air's lift and drag), so you fly a few metres
//                above it and touch down gently; distance lines every
//                5 m, the K-point (red) and the hill size (HS)
//   OUT-RUN      curving out flat; the results board and the fans
//   JUDGES       their tower beside the landing hill
// In the air the jumper's body and skis are a wing (V-style): lift
// carries you much further than a plain jump. SPACE right at the edge
// springs you off for a longer flight. The distance is measured along
// the landing hill from the edge; points as in real competitions: 60
// at the K-point, plus or minus per metre, and five judges' style marks
// (highest and lowest dropped).
// --------------------------------------------------

// Where: the slope east of the Leisee, by Sunnegga, facing down to the
// south (the search below fits the hill to the real ground there). Chosen
// for the least snow built up, clear of the lake and of every piste
const SITE = { x: 3989, z: -5841, heading: -4 };

const RAD = Math.PI / 180;
const INRUN_ANGLE = 35;          // degrees, the steep straight of the in-run
const TABLE_ANGLE = 10;          // the take-off table points 10° down
const TABLE = 6.5;               // metres of table before the edge
const CURVE = 24;                // metres (across the map) of the curve between them
const INRUN_DROP = 52;           // metres from the start bench down to the edge
const PLATFORM = 5;              // metres of start platform behind the bench
const DECK_HALF = 1.5;           // half width of the in-run's track
const PLATFORM_HALF = 3;
const STEP = 2.4;                // the landing hill starts this far below the edge
const DESIGN_SPEED = 27;          // m/s off the edge, the flight the hill is shaped round
const DESIGN_POP = 2.5;          // m/s: the jumper's spring off the table (SPACE)
const OUT_SLOPE = 0;             // the out-run's fall (rise per metre): level, to slow down on
const OUTRUN = 70;               // metres of flat out-run
const BLEND = 45;                // metres where it runs back into the natural slope

// The flight: lift and drag of a V-style jumper (per metre of mass: m/s²
// per (m/s)²). Together with the skier's own air drag (player.ts) the
// glide is about 1 : 1.6, as in real V-style jumping.
export const JUMP_LIFT = 0.0065;
export const JUMP_DRAG = 0.0015;
const PLAYER_AIR_DRAG = 0.0020;     // (player.ts AIR_DRAG_UPRIGHT, for the design flight)

const SNOW: RGB = [246, 248, 252];
const TRACK: RGB = [206, 218, 232];
const LINE_5: RGB = [150, 176, 222];
const LINE_10: RGB = [60, 96, 196];
const K_LINE: RGB = [214, 30, 36];
const HS_LINE: RGB = [40, 150, 80];
const WOOD: RGB = [150, 104, 62];
const WOOD_DARK: RGB = [104, 70, 42];
const STEEL: RGB = [150, 156, 164];
const DARK: RGB = [38, 40, 44];
const GLASS: RGB = [40, 62, 84];
const WHITE: RGB = [236, 236, 232];
const RED: RGB = [196, 28, 34];

const smooth = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
const STEP_S = 0.25;            // metres between the profile's samples

interface JumpResult { distance: number; points: number; style: number[]; fell: boolean }

// ---------- THE COMPETITION ----------
// Ten jumpers, two rounds (the second in reverse order of the standings,
// the leader last), points of both rounds added up. The rivals are
// made-up jumpers (common family names of their countries, a couple from
// old Zermatt families); each has a style of their own: speed in the
// in-run, spring off the table, how well they fly.
const RIVALS: [string, string][] = [
    ['M. Julen', 'SUI'], ['S. Perren', 'SUI'], ['L. Huber', 'AUT'], ['J. Gruber', 'AUT'], ['E. Hansen', 'NOR'],
    ['A. Lie', 'NOR'], ['T. Wagner', 'GER'], ['N. Becker', 'GER'], ['K. Novak', 'SLO'], ['P. Nowak', 'POL'],
    ['R. Sato', 'JPN'], ['V. Virtanen', 'FIN']
];
const PRIZES: [number, number][] = [[900, 500], [500, 300], [300, 200]];      // CHF and reputation for 1st..3rd
interface Jumper { name: string; nation: string; you: boolean; lift: number; pop: number; speed: number; steady: number; rounds: (JumpResult | null)[] }
interface Flight2D { s: number; y: number; vh: number; vv: number }
interface Ghost { jumper: Jumper; phase: 'inrun' | 'air' | 'out' | 'gone'; s: number; v: number; air: Flight2D; lift: number; result: JumpResult | null; time: number }
interface Competition { round: number; order: Jumper[]; jumpers: Jumper[]; index: number; wait: number; ghost: Ghost | null; yourTurn: boolean; launched: boolean; over: number; shown: string }

export class ResortSkiJump {
    private readonly ground: ResortGround;
    // the hill's frame: the edge, downhill (dx, dz) and across (px, pz)
    private ex = 0; private ez = 0; private ey = 0;
    private dx = 0; private dz = 1; private px = 1; private pz = 0;
    readonly heading: number;
    // the profiles (heights relative to the edge), every STEP_S metres
    private inrun: number[] = [];       // [i] at s = -i * STEP_S
    private inrunLength = 0;            // metres from the bench to the edge (across the map)
    private hill: number[] = [];        // [i] at s = i * STEP_S
    private arc: number[] = [];         // metres along the hill's surface to there
    readonly k: number;                 // the K-point and the hill size: metres along the hill
    readonly hs: number;
    private kS = 0; private hsS = 0;    // ...where they are, across the map
    private outStart = 0;               // where the out-run starts and ends (s)
    private end = 0;

    // the game
    private fans: RaceFans | null = null;
    private hint!: HTMLDivElement;
    private keys = { enter: false, go: false, compete: false };
    private onBench = false;          // sitting on the start bench, waiting to go (W)
    private flight: { vh: number; vv: number; slope: number } | null = null;
    private lastFlight = { vh: 0, vv: 0 };
    private results: JumpResult[] = [];
    private best: JumpResult | null = null;
    private board: { canvas: HTMLCanvasElement; texture: pc.Texture } | null = null;
    private near = false;
    private jumps = 0;
    private comp: Competition | null = null;
    private makePerson: (() => Person) | null = null;
    private person: Person | null = null;
    private panel!: HTMLDivElement;
    private readonly floodlights: pc.Entity[] = [];
    private readonly yaw = new pc.Quat();
    private readonly tilt = new pc.Quat();

    constructor(ground: ResortGround) {
        this.ground = ground;
        this.heading = this.layOut();
        this.k = Math.round(this.arcAt(this.kS));
        this.hs = Math.round(this.arcAt(this.hsS));
        try { this.best = JSON.parse(localStorage.getItem('alpine.skiJump.best') ?? 'null'); } catch { this.best = null; }
        console.log(`ALPINE: ski jump at Sunnegga: K ${this.k} · HS ${this.hs}, in-run ${Math.round(this.inrunLength)} m, edge ${Math.round(this.ey)} m`);
    }

    // ---------- THE SHAPE ----------

    private layOut(): number {
        const g = this.ground;
        // the in-run: from the edge back up (angles across the map)
        const angleAt = (u: number) => u < TABLE ? TABLE_ANGLE : u < TABLE + CURVE ? TABLE_ANGLE + (INRUN_ANGLE - TABLE_ANGLE) * (u - TABLE) / CURVE : INRUN_ANGLE;
        this.inrun = [0];
        for (let i = 1; this.inrun[i - 1] < INRUN_DROP; i++) {
            const u = (i - 0.5) * STEP_S;
            this.inrun.push(this.inrun[i - 1] + Math.tan(angleAt(u) * RAD) * STEP_S);
        }
        this.inrunLength = (this.inrun.length - 1) * STEP_S;

        // the design flight: off the edge at DESIGN_SPEED, the lift and drag of the air
        const traj: number[] = [0];
        {
            let vh = DESIGN_SPEED * Math.cos(TABLE_ANGLE * RAD) + DESIGN_POP * Math.sin(TABLE_ANGLE * RAD);
            let vv = -DESIGN_SPEED * Math.sin(TABLE_ANGLE * RAD) + DESIGN_POP * Math.cos(TABLE_ANGLE * RAD);
            let x = 0, y = 0, next = STEP_S;
            const dt = 0.002;
            while (x < 220) {
                const v = Math.hypot(vh, vv);
                const ah = -PLAYER_AIR_DRAG * vh * vh + v * (-JUMP_LIFT * vv - JUMP_DRAG * vh);
                const av = -9.81 + v * (JUMP_LIFT * vh - JUMP_DRAG * vv);
                vh += ah * dt; vv += av * dt;
                const nx = x + vh * dt, ny = y + vv * dt;
                while (next <= nx) { traj.push(y + (ny - y) * (next - x) / (nx - x)); next += STEP_S; }
                x = nx; y = ny;
            }
        }
        const slopeOf = (a: number[], i: number) => (a[Math.min(a.length - 1, i + 1)] - a[Math.max(0, i - 1)]) / (2 * STEP_S);
        // the K-point: where the flight is 37° steep (or at most 130 m out)
        let kI = traj.length - 2;
        for (let i = 4; i < traj.length - 1; i++) if (-slopeOf(traj, i) >= Math.tan(37 * RAD) || i * STEP_S >= 130) { kI = i; break; }
        this.kS = kI * STEP_S;
        // the landing hill: under the flight, the gap closing at the K-point
        this.hill = [];
        for (let i = 0; i <= kI; i++) {
            const u = i / kI;
            this.hill.push(traj[i] - (STEP + 2.8 * Math.sin(Math.PI * u)) * (1 - u * u * u));
        }
        const kSlope = (this.hill[kI] - this.hill[kI - 4]) / (4 * STEP_S);
        // straight on to the hill size, then curving out
        this.hsS = this.kS * 1.11;
        const curve = 60;
        this.outStart = this.hsS + curve;
        this.end = this.outStart + OUTRUN;
        for (let i = kI + 1; i * STEP_S <= this.end + BLEND; i++) {
            const s = i * STEP_S;
            const slope = s <= this.hsS ? kSlope : kSlope + (-OUT_SLOPE - kSlope) * smooth((s - this.hsS) / curve);
            this.hill.push(this.hill[i - 1] + slope * STEP_S);
        }
        this.arc = [0];
        for (let i = 1; i < this.hill.length; i++) this.arc.push(this.arc[i - 1] + Math.hypot(STEP_S, this.hill[i] - this.hill[i - 1]));

        // Where exactly: slide it up and down the slope and turn it a
        // little, for the place where it needs the least snow built up
        // (and stays clear of lifts, houses and the lake)
        let best: { score: number; ox: number; oz: number; h: number } | null = null;
        for (let turn = -4; turn <= 4; turn += 4) {
            const h = (SITE.heading + turn) * RAD, dx = Math.sin(h), dz = Math.cos(h);
            for (let shift = -20; shift <= 20; shift += 5) {
                const ox = SITE.x + dx * shift, oz = SITE.z + dz * shift;
                const fit = this.fit(ox, oz, dx, dz, (x, z) => g.baseHeight(x, z));
                if (!fit) continue;
                if (best && fit.score >= best.score) continue;
                this.stand(ox, oz, h, fit.edge);
                if (this.floodsLake()) continue;
                best = { score: fit.score, ox, oz, h: SITE.heading + turn };
            }
        }
        const chosen = best ?? { ox: SITE.x, oz: SITE.z, h: SITE.heading, score: 0 };
        const h = chosen.h * RAD;
        this.stand(chosen.ox, chosen.oz, h, 0);

        // groomed (no drifts, no erosion's ridges), then the exact height
        const line: Point[] = [];
        for (let s = -this.inrunLength - PLATFORM - 10; s <= this.end + BLEND; s += 8) line.push(this.at(s, 0));
        g.markVillage(line, 34);
        const fit = this.fit(this.ex, this.ez, this.dx, this.dz, (x, z) => g.landHeight(x, z))
            ?? this.fit(this.ex, this.ez, this.dx, this.dz, (x, z) => g.landHeight(x, z), true)!;
        this.ey = fit.edge;

        // the landing hill: snow
        const reach = 80;
        const corners = [this.at(-12, -reach), this.at(-12, reach), this.at(this.end + BLEND, -reach), this.at(this.end + BLEND, reach)];
        const box = (pts: Point[], pad: number) => ({
            minX: Math.min(...pts.map(p => p[0])) - pad, maxX: Math.max(...pts.map(p => p[0])) + pad,
            minZ: Math.min(...pts.map(p => p[1])) - pad, maxZ: Math.max(...pts.map(p => p[1])) + pad
        });
        g.addSnow({ ...box(corners, 2), height: (x, z) => this.snowFill(x, z) });
        // the in-run: a deck on the scaffold
        const deckCorners = [this.at(-this.inrunLength - PLATFORM, -PLATFORM_HALF), this.at(-this.inrunLength - PLATFORM, PLATFORM_HALF), this.at(0, -PLATFORM_HALF), this.at(0, PLATFORM_HALF)];
        g.addDeck({ ...box(deckCorners, 1), top: (x, z) => this.deckTop(x, z) });
        return chosen.h;
    }

    // The hill's frame: its edge at (ox, oz), so high, facing h
    private stand(ox: number, oz: number, h: number, edge: number) {
        this.dx = Math.sin(h); this.dz = Math.cos(h);
        this.px = this.dz; this.pz = -this.dx;
        this.ex = ox; this.ez = oz; this.ey = edge;
    }

    // Would its snow lie on a frozen lake (or on its bank)? The ice must
    // stay level: people fish there
    private floodsLake(): boolean {
        const g = this.ground, far = this.end + BLEND + 80;
        for (const { box } of blockBoxes(g.resort.lifts, g.resort.water).water) {
            if (this.ex < box[0] - far || this.ex > box[2] + far || this.ez < box[1] - far || this.ez > box[3] + far) continue;
            for (let x = box[0] - 12; x <= box[2] + 12; x += 5) for (let z = box[1] - 12; z <= box[3] + 12; z += 5) {
                if (g.lakeAmount(x, z) > 0 && Math.abs(this.snowFill(x, z)) > 0.01) return true;
            }
        }
        return false;
    }

    // How high the edge should be at (ox, oz): the landing hill set into
    // the slope as a real one is (dug in where the ground is higher, built
    // up where it's lower, about as much of each), the in-run's scaffold
    // at least 1.5 m clear of the ground; and how much earth-moving
    // (snow-moving) that takes. null: in the way of something
    private fit(ox: number, oz: number, dx: number, dz: number, land: (x: number, z: number) => number, force = false): { edge: number; score: number } | null {
        const px = dz, pz = -dx;
        const at = (s: number, t: number): Point => [ox + dx * s + px * t, oz + dz * s + pz * t];
        let lowest = -Infinity;
        const samples: [number, number, number][] = [];       // s, t, land
        for (let s = -this.inrunLength - PLATFORM; s <= this.end; s += 4) {
            const ts = s < 0 ? [-PLATFORM_HALF, 0, PLATFORM_HALF] : [-this.half(s), -this.half(s) / 2, 0, this.half(s) / 2, this.half(s)];
            for (const t of ts) {
                const [x, z] = at(s, t);
                if (!force && this.blocked(x, z)) return null;
                const h = land(x, z);
                samples.push([s, t, h]);
                if (s < 0) lowest = Math.max(lowest, h + 1.5 - this.inrunAt(s));
            }
        }
        // the space beside it (judges, board, fans) clear too
        for (let s = 0; s <= this.end; s += 10) for (const t of [-34, 30]) {
            const [x, z] = at(s, t);
            if (!force && this.blocked(x, z)) return null;
        }
        // (cut and fill balanced: the average of the ground under the hill)
        let sum = 0, count = 0;
        for (const [s, , h] of samples) if (s >= 0) { sum += h - this.hillAt(s); count++; }
        const edge = Math.max(lowest, sum / Math.max(1, count) + 0.5);
        let moved = 0, tower = 0;
        for (const [s, , h] of samples) {
            if (s >= 0) moved += Math.abs(edge + this.hillAt(s) - h);
            else tower = Math.max(tower, edge + this.inrunAt(s) - h);
        }
        return { edge, score: moved / Math.max(1, count) + 0.05 * Math.max(0, tower - 12) ** 2 };
    }

    private blocked(x: number, z: number): boolean {
        const r = this.ground.resort;
        // (the search for the place asks this tens of thousands of
        // times: a lift or lake whose box is far away can't be in the way)
        const boxes = blockBoxes(r.lifts, r.water);
        for (const { lift, box } of boxes.lifts) {
            if (x < box[0] - 25 || x > box[2] + 25 || z < box[1] - 25 || z > box[3] + 25) continue;
            for (let i = 1; i < lift.points.length; i++) if (segmentDistance(x, z, lift.points[i - 1], lift.points[i]) < 25) return true;
        }
        const cells = buildingCells(r.buildings), cx = Math.floor(x / BUILDING_CELL), cz = Math.floor(z / BUILDING_CELL);
        for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) {
            for (const [bx, bz] of cells.get(i * 100000 + j) ?? []) if (Math.hypot(bx - x, bz - z) < 22) return true;
        }
        for (const { water, box } of boxes.water) {
            if (x < box[0] - 12 || x > box[2] + 12 || z < box[1] - 12 || z > box[3] + 12) continue;
            if (inside(water.outer, x, z) || nearOutline(water.outer, x, z, 12)) return true;
        }
        return false;
    }

    private half(s: number): number {
        return 11 + 5 * smooth(s / Math.max(1, this.outStart));
    }

    private at(s: number, t: number): Point {
        return [this.ex + this.dx * s + this.px * t, this.ez + this.dz * s + this.pz * t];
    }

    private frame(x: number, z: number): [number, number] {
        const rx = x - this.ex, rz = z - this.ez;
        return [rx * this.dx + rz * this.dz, rx * this.px + rz * this.pz];
    }

    // The in-run's height (relative to the edge), s ≤ 0
    private inrunAt(s: number): number {
        const f = Math.min(this.inrun.length - 1, Math.max(0, -s / STEP_S));
        const i = Math.floor(f), j = Math.min(this.inrun.length - 1, i + 1);
        return this.inrun[i] + (this.inrun[j] - this.inrun[i]) * (f - i);
    }

    // The landing hill's height (relative to the edge), s ≥ 0
    private hillAt(s: number): number {
        const f = Math.min(this.hill.length - 1, Math.max(0, s / STEP_S));
        const i = Math.floor(f), j = Math.min(this.hill.length - 1, i + 1);
        return this.hill[i] + (this.hill[j] - this.hill[i]) * (f - i);
    }

    private arcAt(s: number): number {
        const f = Math.min(this.arc.length - 1, Math.max(0, s / STEP_S));
        const i = Math.floor(f), j = Math.min(this.arc.length - 1, i + 1);
        return this.arc[i] + (this.arc[j] - this.arc[i]) * (f - i);
    }

    // The deck's top at a point (-Infinity off it)
    private deckTop(x: number, z: number): number {
        const [s, t] = this.frame(x, z);
        if (s > 0 || s < -this.inrunLength - PLATFORM) return -Infinity;
        const half = s < -this.inrunLength ? PLATFORM_HALF : DECK_HALF;
        if (Math.abs(t) > half) return -Infinity;
        return this.ey + this.inrunAt(s);
    }

    // The snow built up for the landing hill at a point (metres)
    private snowFill(x: number, z: number): number {
        const g = this.ground;
        const [s, t] = this.frame(x, z);
        if (s < -8 || s > this.end + BLEND) return 0;
        const sc = Math.max(0, s);
        const half = this.half(sc);
        const top = this.ey + this.hillAt(sc);
        const at = Math.abs(t);
        // (beside it: a wide, gentle bank into the natural slope, up or down)
        let fill = top - g.landHeight(x, z);
        if (at > half) {
            const side = this.sideOf(sc, Math.sign(t));
            if (at > half + side) return 0;
            fill *= 1 - smooth((at - half) / side);
        }
        // behind the knoll (under the table): a bank back to the ground
        if (s < 0) fill *= smooth((s + 8) / 8);
        // the end of the out-run: back into the natural slope
        if (s > this.end) fill *= 1 - smooth((s - this.end) / BLEND);
        return fill;
    }

    // Is the ground under the hill's own snow here?
    covers(x: number, z: number): boolean {
        return Math.abs(x - this.ex) < 400 && Math.abs(z - this.ez) < 400 && Math.abs(this.snowFill(x, z)) > 0.1;
    }

    // ---------- DRAWING IT (once the mountain's light exists) ----------

    build(macro: MacroMaps) {
        const g = this.ground;
        const snow = new MeshBuilder(), b = new MeshBuilder();

        // the lines across the landing hill (the snow itself is the
        // mountain's: the terrain draws the built hill): every 5 m from half
        // the K-point to the hill size, the K-point red, the hill size green
        const lines: { d: number; color: RGB; width: number }[] = [];
        for (let d = Math.ceil(this.k * 0.5 / 5) * 5; d <= this.hs; d += 5) {
            if (Math.abs(d - this.k) > 1 && Math.abs(d - this.hs) > 1) lines.push({ d, color: d % 10 === 0 ? LINE_10 : LINE_5, width: 0.22 });
        }
        lines.push({ d: this.k, color: K_LINE, width: 0.6 }, { d: this.hs, color: HS_LINE, width: 0.45 });
        for (const line of lines) {
            const s = this.sAtArc(line.d), half = this.half(s);
            const n = Math.ceil(half * 2);
            b.addSurface(1, n, (r, c) => {
                const [x, z] = this.at(s + (r - 0.5) * line.width, -half + c * 2 * half / n);
                return [x, Math.max(g.snowHeight(x, z), g.drawnHeight(x, z)) + 0.06, z];
            }, { color: () => line.color, facing: [0, 1, 0] });
        }

        this.buildInrun(b, snow);
        this.buildJudges(b);
        const boardAt = this.at(this.outStart + 12, this.half(this.outStart) + 9);
        this.buildBoardStand(b, boardAt);

        const snowMaterial = new pc.StandardMaterial();
        snowMaterial.diffuseVertexColor = true;
        snowMaterial.useMetalness = true;
        snowMaterial.metalness = 0;
        snowMaterial.gloss = 0.35;
        applyMountainLight(snowMaterial, macro);
        snowMaterial.update();
        const material = new pc.StandardMaterial();
        material.diffuseVertexColor = true;
        material.useMetalness = true;
        material.metalness = 0;
        material.gloss = 0.4;
        material.cull = pc.CULLFACE_NONE;
        applyMountainLight(material, macro);
        material.update();
        const entity = new pc.Entity('Ski jump');
        entity.addComponent('render', {
            meshInstances: [
                new pc.MeshInstance(snow.toMesh(app.graphicsDevice), snowMaterial),
                new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)
            ],
            castShadows: true, receiveShadows: true
        });
        app.root.addChild(entity);

        this.buildFloodlights(b, macro);
        this.buildDistanceBoards(macro);
        this.buildBanners(macro);
        this.buildBoard(boardAt);
        this.fans = new RaceFans(g, macro);

        // on screen: what to do here
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        this.panel = document.createElement('div');
        this.panel.className = 'jump-standings';
        document.querySelector('#hud')!.appendChild(this.panel);
        window.addEventListener('keydown', event => {
            if (event.repeat || isMenuOpen()) return;
            if (event.key === 'Enter') this.keys.enter = true;
            const k = event.key.toLowerCase();
            if (k === 'c') this.keys.compete = true;
            if (k === 'w' || k === 'arrowup') this.keys.go = true;
        });
    }

    // A box in the hill's frame: centre (s, t, y), size along, across, up
    private box(b: MeshBuilder, s: number, t: number, y: number, along: number, across: number, up: number, color: RGB, colors?: { top?: RGB; front?: RGB }) {
        const [cx, cz] = this.at(s, t);
        const ax = this.dx * along / 2, az = this.dz * along / 2;
        const bx = this.px * across / 2, bz = this.pz * across / 2;
        const h = up / 2;
        const corner = (i: number, j: number, k: number): Vec3Tuple => [cx + ax * i + bx * j, y + h * k, cz + az * i + bz * j];
        const quad = (p: Vec3Tuple[], normal: Vec3Tuple, c: RGB) =>
            b.addSurface(1, 1, (r, col) => p[r * 2 + col], { color: () => c, facing: normal });
        const n = (x: number, yy: number, z: number): Vec3Tuple => [x, yy, z];
        quad([corner(-1, -1, 1), corner(-1, 1, 1), corner(1, -1, 1), corner(1, 1, 1)], n(0, 1, 0), colors?.top ?? color);
        quad([corner(-1, -1, -1), corner(1, -1, -1), corner(-1, 1, -1), corner(1, 1, -1)], n(0, -1, 0), color);
        quad([corner(1, -1, -1), corner(1, 1, -1), corner(1, -1, 1), corner(1, 1, 1)], n(this.dx, 0, this.dz), colors?.front ?? color);
        quad([corner(-1, -1, -1), corner(-1, -1, 1), corner(-1, 1, -1), corner(-1, 1, 1)], n(-this.dx, 0, -this.dz), color);
        quad([corner(-1, 1, -1), corner(-1, 1, 1), corner(1, 1, -1), corner(1, 1, 1)], n(this.px, 0, this.pz), color);
        quad([corner(-1, -1, -1), corner(1, -1, -1), corner(-1, -1, 1), corner(1, -1, 1)], n(-this.px, 0, -this.pz), color);
    }

    private point(s: number, t: number, y: number): Vec3Tuple {
        const [x, z] = this.at(s, t);
        return [x, y, z];
    }

    // The in-run: snow track with two grooves on a wooden deck, side
    // boards and a railing, on a steel scaffold down to the ground; the
    // start platform and bench, a stair up from behind
    private buildInrun(b: MeshBuilder, snow: MeshBuilder) {
        const g = this.ground;
        const from = -this.inrunLength - PLATFORM;
        const rows: number[] = [];
        for (let s = from; s <= 0.001; s += 0.5) rows.push(Math.min(0, s));
        const top = (s: number) => this.ey + this.inrunAt(s);
        // the snow track (and the platform's snow)
        const across = 12;
        snow.addSurface(rows.length - 1, across, (r, c) => {
            const s = rows[r];
            const half = s < -this.inrunLength ? PLATFORM_HALF : DECK_HALF;
            const t = -half + c * 2 * half / across;
            return this.point(s, t, top(s) + 0.02);
        }, {
            facing: [0, 1, 0],
            color: (r, c) => {
                const s = rows[r];
                const half = s < -this.inrunLength ? PLATFORM_HALF : DECK_HALF;
                const t = -half + (c + 0.5) * 2 * half / across;
                return s > -this.inrunLength && Math.abs(Math.abs(t) - 0.14) < 0.1 ? TRACK : SNOW;
            }
        });
        // the deck's sides (boards) and underside, a railing
        for (const side of [-1, 1]) {
            const board: Vec3Tuple[][] = [];
            const rail: Vec3Tuple[] = [];
            for (const s of rows) {
                const half = s < -this.inrunLength ? PLATFORM_HALF : DECK_HALF;
                board.push([this.point(s, side * (half + 0.04), top(s) - 0.6), this.point(s, side * (half + 0.04), top(s) + 0.25)]);
                rail.push(this.point(s, side * (half + 0.04), top(s) + 1.05));
            }
            b.addSurface(rows.length - 1, 1, (r, c) => board[r][c], { color: () => WOOD, facing: [this.px * side, 0, this.pz * side] });
            b.addTube(rail, 0.03, 6, WOOD_DARK);
            for (let i = 0; i < rows.length; i += 4) {
                const [x, y, z] = rail[i];
                b.addBeam([x, y - 0.85, z], [x, y, z], 0.03, WOOD_DARK, 5);
            }
        }
        b.addSurface(rows.length - 1, 1, (r, c) => {
            const s = rows[r];
            const half = s < -this.inrunLength ? PLATFORM_HALF : DECK_HALF;
            return this.point(s, (c ? 1 : -1) * (half + 0.04), top(s) - 0.6);
        }, { color: () => WOOD_DARK, facing: [0, -1, 0] });
        // the front of the table: a wooden face down to the snow below
        {
            const y0 = top(0);
            const [lx, lz] = this.at(0, -DECK_HALF), [rx, rz] = this.at(0, DECK_HALF);
            const low = Math.min(g.snowHeight(lx, lz), g.snowHeight(rx, rz)) - 0.3;
            b.addSurface(1, 1, (r, c) => [c ? rx : lx, r ? y0 + 0.02 : low, c ? rz : lz], { color: () => WOOD_DARK, facing: [this.dx, 0, this.dz] });
        }
        // the scaffold: pairs of posts every 3 m, ledgers, braces
        let prev: { s: number; low: [number, number]; } | null = null;
        for (let s = -0.6; s >= from + 0.3; s -= 3) {
            const posts = [-1, 1].map(side => {
                const t = side * (s < -this.inrunLength ? PLATFORM_HALF - 0.2 : DECK_HALF - 0.1);
                const [x, z] = this.at(s, t);
                return { x, z, t, foot: g.snowHeight(x, z) - 0.3, head: top(s) - 0.6 };
            });
            if (posts.every(p => p.head - p.foot < 0.6)) continue;
            for (const p of posts) {
                b.addBeam([p.x, p.foot, p.z], [p.x, p.head, p.z], 0.05, STEEL, 6);
                b.addRoundedBox([p.x, p.foot + 0.3, p.z], [0.4, 0.08, 0.4], 0.2, DARK);
            }
            for (let y = Math.max(posts[0].foot, posts[1].foot) + 1.8; y < Math.min(posts[0].head, posts[1].head) - 0.3; y += 2) {
                b.addBeam([posts[0].x, y, posts[0].z], [posts[1].x, y, posts[1].z], 0.03, STEEL, 5);
            }
            // a cross brace between the posts
            const lowY = Math.max(posts[0].foot, posts[1].foot) + 0.6, highY = Math.min(posts[0].head, posts[1].head) - 0.2;
            if (highY - lowY > 1) b.addBeam([posts[0].x, lowY, posts[0].z], [posts[1].x, highY, posts[1].z], 0.025, STEEL, 5);
            // along the in-run: ledgers and a diagonal to the pair before
            if (prev) {
                for (const side of [0, 1]) {
                    const p = posts[side];
                    const [qx, qz] = this.at(prev.s, p.t);
                    const qFoot = g.snowHeight(qx, qz) - 0.3, qHead = top(prev.s) - 0.6;
                    const midP = (p.foot + p.head) / 2, midQ = (qFoot + qHead) / 2;
                    b.addBeam([p.x, midP, p.z], [qx, midQ, qz], 0.025, STEEL, 5);
                    b.addBeam([p.x, p.foot + 0.5, p.z], [qx, qHead - 0.1, qz], 0.022, STEEL, 5);
                }
            }
            prev = { s, low: [posts[0].foot, posts[1].foot] };
        }
        // the start bench: a bar across the track
        const benchS = -this.inrunLength + 0.4;
        b.addBeam(this.point(benchS, -DECK_HALF, top(benchS) + 0.45), this.point(benchS, DECK_HALF, top(benchS) + 0.45), 0.05, RED, 8);
        for (const side of [-1, 1]) b.addBeam(this.point(benchS, side * DECK_HALF, top(benchS)), this.point(benchS, side * DECK_HALF, top(benchS) + 0.45), 0.04, DARK, 6);
        // the coaches' / starter's hut on the platform
        const hutS = -this.inrunLength - PLATFORM + 1.3, hutY = top(hutS);
        this.box(b, hutS, PLATFORM_HALF - 1.1, hutY + 1.2, 2.2, 2, 2.4, WOOD, { top: DARK });
        this.box(b, hutS + 0.6, PLATFORM_HALF - 1.1, hutY + 1.6, 1.0, 2.02, 0.7, GLASS);
        // the stair up to the platform from behind (down the slope's rise)
        {
            const platS = -this.inrunLength - PLATFORM, platY = top(platS);
            let s = platS, y = platY;
            const t = -PLATFORM_HALF + 0.6;
            const rail: Vec3Tuple[] = [];
            for (let n = 0; n < 120; n++) {
                const [x, z] = this.at(s, t);
                const ground = g.snowHeight(x, z);
                if (y <= ground + 0.1) break;
                this.box(b, s - 0.14, t, y - 0.04, 0.28, 1.0, 0.06, WOOD);
                rail.push(this.point(s, t - 0.55, y + 0.95));
                if (n % 6 === 0) b.addBeam([x, ground - 0.3, z], [x, y - 0.06, z], 0.04, STEEL, 5);
                s -= 0.28; y -= 0.22;
            }
            if (rail.length > 1) b.addTube(rail, 0.025, 5, STEEL);
        }
    }

    // The judges' tower: beside the landing hill near the K-point,
    // looking across it through a glass front
    private buildJudges(b: MeshBuilder) {
        const g = this.ground;
        const s = this.kS * 0.7;
        const t = -(this.half(s) + this.sideOf(s, -1) + 7);
        let foot = Infinity;
        for (const [ds, dt] of [[-3, -2.5], [3, -2.5], [-3, 2.5], [3, 2.5]]) { const [x, z] = this.at(s + ds, t + dt); foot = Math.min(foot, g.snowHeight(x, z)); }
        foot -= 0.4;
        const height = Math.max(6, this.ey + this.hillAt(s) + 4 - foot);
        this.box(b, s, t, foot + height / 2, 6, 5, height, WOOD);
        this.box(b, s, t, foot + height + 1.4, 6.4, 5.4, 2.8, WHITE);
        this.box(b, s, t + 2.72, foot + height + 1.5, 5.8, 0.06, 2.0, GLASS);
        this.box(b, s, t, foot + height + 2.95, 7.2, 6.2, 0.3, DARK);
        // the stair up the back
        for (let i = 0; i < 18; i++) this.box(b, s - 2 + i * 0.25, t - 2.9, foot + 0.3 + i * (height - 0.3) / 18, 0.3, 0.9, 0.06, STEEL);
        // a flagpole
        const [fx, fz] = this.at(s + 3.2, t + 2.6);
        b.addBeam([fx, foot + height, fz], [fx, foot + height + 7, fz], 0.04, WHITE, 6);
        b.addSurface(1, 1, (r, c) => [fx + this.dx * c * 1.6, foot + height + 5.6 + r * 1.1, fz + this.dz * c * 1.6], { color: () => RED, facing: [this.px, 0, this.pz] });
    }

    // How wide the bank beside the hill is (wider where it's higher or deeper)
    private sideOf(s: number, sign: number): number {
        const [x, z] = this.at(s, sign * this.half(s));
        return 8 + 2.6 * Math.abs(this.ey + this.hillAt(s) - this.ground.landHeight(x, z));
    }

    // Floodlight masts both sides of the hill (as for a night
    // competition): their lamps glow after dark, and the biggest throw
    // real light onto the landing hill and the out-run
    private buildFloodlights(b: MeshBuilder, macro: MacroMaps) {
        const g = this.ground;
        const heads = new MeshBuilder();
        const spots = [this.kS * 0.3, this.kS * 0.95, this.outStart + 15];
        for (const s of [-6, this.kS * 0.3, this.kS * 0.65, this.kS * 0.95, this.hsS + 25, this.outStart + 15]) {
            for (const side of [-1, 1]) {
                const t = side * (this.half(Math.max(0, s)) + this.sideOf(Math.max(0, s), side) * 0.35 + 6);
                const [x, z] = this.at(s, t);
                const foot = g.snowHeight(x, z) - 0.5, top = foot + 20;
                b.addBeam([x, foot, z], [x, top, z], 0.16, STEEL, 8);
                b.addBeam([x, foot, z], [x, foot + 1.2, z], 0.3, DARK, 8);
                // the lamp frame: a row of lamps leaning in towards the hill
                const [cx, cz] = this.at(s, t - side * 0.5);
                for (const k of [-1, 0, 1]) {
                    const lx = cx + this.dx * k * 0.8, lz = cz + this.dz * k * 0.8;
                    heads.addRoundedBox([lx, top + 0.3, lz], [0.6, 0.45, 0.6], 0.25);
                }
                b.addBeam(this.point(s - 1.3, t, top), this.point(s + 1.3, t, top), 0.06, DARK, 6);
                if (side > 0 && spots.includes(s)) continue;
                if (!spots.includes(s)) continue;
                // the real light: aimed across and down at the hill's middle
                const light = new pc.Entity('Ski jump floodlight');
                light.addComponent('light', {
                    type: 'spot', color: new pc.Color(1, 0.96, 0.88), intensity: 0.55, range: 130,
                    innerConeAngle: 30, outerConeAngle: 55, castShadows: false
                });
                const [tx, tz] = this.at(s + 12, 0);
                const ty = g.snowHeight(tx, tz);
                const dir = new pc.Vec3(tx - x, ty - top, tz - z).normalize();
                const axis = new pc.Vec3().cross(new pc.Vec3(0, -1, 0), dir);
                const angle = Math.acos(Math.max(-1, Math.min(1, -dir.y))) * 180 / Math.PI;
                light.setPosition(x, top, z);
                if (axis.lengthSq() > 1e-8) light.setRotation(new pc.Quat().setFromAxisAngle(axis.normalize(), angle));
                light.enabled = false;
                app.root.addChild(light);
                this.floodlights.push(light);
            }
        }
        const lamp = new pc.StandardMaterial();
        lamp.diffuse = new pc.Color(0.3, 0.3, 0.3);
        lamp.emissive = new pc.Color(1, 0.95, 0.85);
        applyMountainLight(lamp, macro);
        glowsAtNight(lamp, 0, 6);
        lamp.update();
        const entity = new pc.Entity('Ski jump floodlight lamps');
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(heads.toMesh(app.graphicsDevice), lamp)], castShadows: false });
        app.root.addChild(entity);
    }

    // The results board's posts (the screen itself: buildBoard)
    private buildBoardStand(b: MeshBuilder, at: Point) {
        const y = this.ground.snowHeight(at[0], at[1]);
        for (const side of [-1, 1]) {
            const x = at[0] + this.px * side * 3.4, z = at[1] + this.pz * side * 3.4;
            b.addBeam([x, y - 0.4, z], [x, y + 7.6, z], 0.12, DARK, 8);
        }
        b.addSurface(1, 1, (r, c) => {
            const side = c ? 1 : -1;
            return [at[0] + this.px * side * 4.1 - this.dx * 0.12, y + 3 + r * 4.8, at[1] + this.pz * side * 4.1 - this.dz * 0.12];
        }, { color: () => DARK, facing: [this.dx, 0, this.dz] });
    }

    // The screen: what was jumped (redrawn after every jump)
    private buildBoard(at: Point) {
        const canvas = document.createElement('canvas');
        canvas.width = 1024; canvas.height = 600;
        const texture = canvasTexture(canvas, 'Ski jump board', true);
        this.board = { canvas, texture };
        this.drawBoard();
        const material = new pc.StandardMaterial();
        material.diffuse = new pc.Color(0, 0, 0);
        material.emissiveMap = texture;
        material.emissive = new pc.Color(1, 1, 1);
        material.update();
        const screen = new pc.Entity('Ski jump results');
        screen.addComponent('render', { type: 'plane', castShadows: false });
        screen.render!.meshInstances[0].material = material;
        const y = this.ground.snowHeight(at[0], at[1]);
        screen.setPosition(at[0], y + 5.3, at[1]);
        // (stood up, facing up the hill: the jumpers read it in the out-run)
        screen.setEulerAngles(90, this.heading + 180, 0);
        screen.setLocalScale(7.8, 1, 4.5);
        app.root.addChild(screen);
    }

    private drawBoard() {
        if (!this.board) return;
        const { canvas, texture } = this.board;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#05070a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#c4161c';
        ctx.fillRect(0, 0, canvas.width, 86);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 52px Arial, Helvetica, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText('SKI JUMPING · SUNNEGGA', 30, 46);
        ctx.textAlign = 'right';
        ctx.font = 'bold 40px Arial, Helvetica, sans-serif';
        ctx.fillText(`K ${this.k} · HS ${this.hs}`, 994, 46);
        // the competition: its standings
        if (this.comp) {
            const comp = this.comp;
            ctx.textAlign = 'left';
            ctx.fillStyle = '#ffd23c';
            ctx.font = 'bold 44px Arial, Helvetica, sans-serif';
            ctx.fillText(comp.over > 0 || (comp.round === 1 && comp.index >= comp.order.length) ? 'FINAL RESULT' : `ROUND ${comp.round + 1} OF 2`, 30, 130);
            ctx.font = 'bold 36px Arial, Helvetica, sans-serif';
            this.standings().slice(0, 8).forEach((j, i) => {
                const y = 190 + i * 46;
                ctx.fillStyle = j.you ? '#ffd23c' : '#e6edf3';
                ctx.textAlign = 'left';
                ctx.fillText(`${i + 1}. ${j.name}${j.nation ? `  ${j.nation}` : ''}`, 30, y);
                ctx.textAlign = 'right';
                const last = j.rounds[comp.round] ?? j.rounds[0];
                if (last) ctx.fillText(`${last.distance.toFixed(1)} m`, 720, y);
                ctx.fillText(this.total(j).toFixed(1), 994, y);
            });
            texture.upload();
            return;
        }
        const last = this.results[this.results.length - 1];
        ctx.textAlign = 'left';
        if (last) {
            ctx.fillStyle = '#ffd23c';
            ctx.font = 'bold 120px Arial, Helvetica, sans-serif';
            ctx.fillText(`${last.distance.toFixed(1)} m`, 30, 180);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 64px Arial, Helvetica, sans-serif';
            ctx.fillText(`${last.points.toFixed(1)} PTS`, 994, 160);
            ctx.font = '34px Arial, Helvetica, sans-serif';
            ctx.fillStyle = '#9fb3c8';
            ctx.fillText(last.fell ? 'FALL' : `STYLE ${last.style.map(v => v.toFixed(1)).join('  ')}`, 994, 222);
        } else {
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 60px Arial, Helvetica, sans-serif';
            ctx.fillText('NEXT JUMPER: YOU', 30, 180);
        }
        // the jumps so far, the best on top
        ctx.textAlign = 'left';
        ctx.font = 'bold 38px Arial, Helvetica, sans-serif';
        const ranked = this.results.map((r, i) => ({ ...r, n: i + 1 })).sort((a, b) => b.points - a.points).slice(0, 5);
        ranked.forEach((r, i) => {
            const y = 300 + i * 52;
            ctx.fillStyle = i === 0 ? '#ffd23c' : '#e6edf3';
            ctx.fillText(`${i + 1}.`, 30, y);
            ctx.fillText(`JUMP ${r.n}`, 100, y);
            ctx.textAlign = 'right';
            ctx.fillText(`${r.distance.toFixed(1)} m`, 700, y);
            ctx.fillText(`${r.points.toFixed(1)}`, 994, y);
            ctx.textAlign = 'left';
        });
        ctx.fillStyle = '#c4161c';
        ctx.fillRect(0, canvas.height - 64, canvas.width, 64);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 34px Arial, Helvetica, sans-serif';
        ctx.fillText(this.best ? `HILL RECORD ${this.best.distance.toFixed(1)} m · ${this.best.points.toFixed(1)} PTS` : 'HILL RECORD: NOT SET YET', 30, canvas.height - 32);
        texture.upload();
    }

    // Distance boards both sides of the landing hill, every 5 m
    // (white, blue numbers; red at the K-point)
    private buildDistanceBoards(macro: MacroMaps) {
        const marks: number[] = [];
        for (let d = Math.ceil(this.k * 0.5 / 5) * 5; d <= this.hs + 0.1; d += 5) marks.push(d);
        if (!marks.includes(this.k)) marks.push(this.k);
        const columns = 4, rows = Math.ceil(marks.length / columns);
        const canvas = document.createElement('canvas');
        canvas.width = 1024; canvas.height = 128 * Math.max(1, rows);
        const ctx = canvas.getContext('2d')!;
        marks.forEach((d, i) => {
            const cx = (i % columns) * 256, cy = Math.floor(i / columns) * 128;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(cx, cy, 256, 128);
            ctx.fillStyle = d === this.k ? '#d61e24' : '#1d3f8f';
            ctx.fillRect(cx, cy + 112, 256, 16);
            ctx.font = 'bold 96px Arial, Helvetica, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(d === this.k ? `K ${d}` : `${d}`, cx + 128, cy + 58);
        });
        const b = new MeshBuilder();
        marks.forEach((d, i) => {
            const s = this.sAtArc(d);
            const u0 = (i % columns) / columns, u1 = u0 + 1 / columns;
            const v0 = Math.floor(i / columns) / rows, v1 = v0 + 1 / rows;     // (v counts from the canvas's top)
            for (const side of [-1, 1]) {
                const t = side * (this.half(s) + 1.2);
                const [x, z] = this.at(s, t);
                const y = this.ground.surfaceHeight(x, z) + 0.15;
                const w = d === this.k ? 1.6 : 1.2;
                // (facing up the hill, turned a little in towards it)
                const fx = -this.dx + this.px * -side * 0.35, fz = -this.dz + this.pz * -side * 0.35;
                const l = Math.hypot(fx, fz), ax = -fz / l, az = fx / l;
                b.addSurface(1, 1, (r, c) => {
                    const k = (c - 0.5) * w;
                    return [x + ax * k, y + r * 0.6, z + az * k];
                }, { color: () => WHITE, facing: [fx / l, 0, fz / l], uv: (r, c) => [c ? u0 : u1, r ? v0 : v1] });
            }
        });
        const material = new pc.StandardMaterial();
        material.diffuseMap = canvasTexture(canvas, 'Ski jump distances', true);
        material.diffuseVertexColor = true;
        material.useMetalness = true;
        material.metalness = 0;
        material.gloss = 0.3;
        material.cull = pc.CULLFACE_NONE;
        applyMountainLight(material, macro);
        material.update();
        const entity = new pc.Entity('Ski jump distances');
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)], castShadows: true });
        app.root.addChild(entity);
    }

    // Banners along the out-run and across its end: it's an event
    private buildBanners(macro: MacroMaps) {
        const canvas = document.createElement('canvas');
        canvas.width = 1024; canvas.height = 256;
        const ctx = canvas.getContext('2d')!;
        const texts = ['SKI JUMPING EVENT · SUNNEGGA', 'ZERMATT · MATTERHORN'];
        texts.forEach((text, i) => {
            const y = i * 128;
            ctx.fillStyle = i ? '#1d3f8f' : '#c4161c';
            ctx.fillRect(0, y, 1024, 128);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, y + 10, 1024, 4);
            ctx.fillRect(0, y + 114, 1024, 4);
            ctx.font = 'bold 64px Arial, Helvetica, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, 512, y + 66);
        });
        const b = new MeshBuilder();
        let n = 0;
        for (let s = this.hsS + 8; s <= this.end - 2; s += 7, n++) {
            for (const side of [-1, 1]) {
                const t = side * (this.half(s) + 0.6);
                const [x0, z0] = this.at(s - 2.9, t), [x1, z1] = this.at(s + 2.9, t);
                const y0 = this.ground.surfaceHeight(x0, z0), y1 = this.ground.surfaceHeight(x1, z1);
                const v = (n + (side > 0 ? 1 : 0)) % 2 ? 0.5 : 0;     // (which line of the canvas, alternating; v counts from its top)
                b.addSurface(1, 1, (r, c) => [c ? x1 : x0, (c ? y1 : y0) + 0.1 + r * 0.9, c ? z1 : z0], {
                    color: () => WHITE, facing: [-this.px * side, 0, -this.pz * side],
                    uv: (r, c) => [side > 0 ? c : 1 - c, r ? v : v + 0.5]
                });
            }
        }
        // an arch over the end of the out-run
        {
            const s = this.end - 4, half = this.half(s) + 1.5;
            const [lx, lz] = this.at(s, -half), [rx, rz] = this.at(s, half);
            const ly = this.ground.surfaceHeight(lx, lz), ry = this.ground.surfaceHeight(rx, rz);
            const top = Math.max(ly, ry) + 5;
            const posts = new MeshBuilder();
            posts.addBeam([lx, ly - 0.4, lz], [lx, top + 1.4, lz], 0.15, DARK, 8);
            posts.addBeam([rx, ry - 0.4, rz], [rx, top + 1.4, rz], 0.15, DARK, 8);
            b.append(posts, new pc.Mat4());
            for (const face of [-1, 1]) {
                b.addSurface(1, 1, (r, c) => {
                    const [x, z] = c ? [rx, rz] : [lx, lz];
                    return [x + this.dx * face * 0.05, top + r * 1.4, z + this.dz * face * 0.05];
                }, { color: () => WHITE, facing: [-this.dx * face, 0, -this.dz * face], uv: (r, c) => [face < 0 ? 1 - c : c, face < 0 ? (r ? 0 : 0.5) : (r ? 0.5 : 1)] });
            }
        }
        const material = new pc.StandardMaterial();
        material.diffuseMap = canvasTexture(canvas, 'Ski jump banners', true);
        material.diffuseVertexColor = true;
        material.useMetalness = true;
        material.metalness = 0;
        material.gloss = 0.3;
        material.cull = pc.CULLFACE_NONE;
        applyMountainLight(material, macro);
        material.update();
        const entity = new pc.Entity('Ski jump banners');
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)], castShadows: true });
        app.root.addChild(entity);
    }

    private sAtArc(d: number): number {
        let i = 0;
        while (i < this.arc.length - 1 && this.arc[i + 1] < d) i++;
        const a = this.arc[i], b = this.arc[Math.min(this.arc.length - 1, i + 1)];
        return (i + (b > a ? (d - a) / (b - a) : 0)) * STEP_S;
    }

    // ---------- THE GAME ----------

    // For the piste map
    get mapPoint(): { x: number; z: number } {
        const [x, z] = this.at(this.kS * 0.5, 0);
        return { x, z };
    }

    // For the piste map's tag
    mapLabel(): string {
        return `K ${this.k} · HS ${this.hs}${this.best ? ` · RECORD ${this.best.distance.toFixed(1)} M` : ''}`;
    }

    // A challenge link: up to the start bench, their distance to beat
    private friend: FriendChallenge | null = null;
    acceptChallenge(f: FriendChallenge): boolean {
        this.friend = f;
        this.goToStart();
        showTrick(`BEAT ${f.name.toUpperCase()}: ${f.score.toFixed(1)} M ON THE SKI JUMP · K ${this.k}`, 8);
        return true;
    }

    // Up the stairs to the start bench, ready to go
    goToStart() {
        const [x, z] = this.at(-this.inrunLength + 1.2, 0);
        placePlayer(x, z, this.heading);
        resetSkiTracks();
        snapCamera();
        this.flight = null;
        player.skiJumper = true;
        this.onBench = true;
        this.keys.go = false;
    }

    // The fans: there while you're near (true: you are)
    placeFans(): boolean {
        const close = Math.hypot(player.x - this.ex, player.z - this.ez) < 600;
        if (close && !this.near && this.fans) {
            const line: Point[] = [], along: number[] = [], halves: number[] = [];
            for (let ds = this.kS; ds <= this.end; ds += 6) { line.push(this.at(ds, 0)); along.push(ds - this.kS); halves.push(this.half(ds) + 1); }
            this.fans.place({ line, along, halves, length: along[along.length - 1] });
        } else if (!close && this.near) this.fans?.clear();
        this.near = close;
        return close;
    }

    update(dt: number, raceActive: boolean) {
        const enter = this.keys.enter, go = this.keys.go, compete = this.keys.compete;
        this.keys.enter = false;
        this.keys.go = false;
        this.keys.compete = false;
        if (!this.hint) return;
        const [s, t] = this.frame(player.x, player.z);
        const inRun = s <= 0.3 && s >= -this.inrunLength - PLATFORM && Math.abs(t) <= PLATFORM_HALF + 0.5
            && player.y > this.ey + this.inrunAt(Math.min(0, s)) - 1.5;
        const onHill = s > -10 && s < this.end + BLEND && Math.abs(t) < this.half(Math.max(0, s)) + 20;
        const close = this.placeFans();
        if (close) this.fans?.update(dt);
        // the floodlights: on after dark, when you're near
        const lit = close && nightLightsOn() > 0.3;
        for (const light of this.floodlights) {
            light.enabled = lit;
            if (lit) light.light!.intensity = 0.55 * nightLightsOn();
        }

        player.skiJumper = !player.onFoot && !player.gliding && !player.wingsuit && (inRun || !!this.flight || (onHill && player.skiJumper));

        // on the start bench: held still until W
        if (this.onBench) {
            if (go || !inRun || player.onFoot || player.airborne) this.onBench = false;
            else {
                const [bx, bz] = this.at(-this.inrunLength + 1.2, 0);
                player.x = bx; player.z = bz; player.speed = 0; player.heading = this.heading;
                player.y = this.ground.surfaceHeight(bx, bz);
            }
        }

        // in the in-run's tracks: kept straight down it
        if (inRun && !player.airborne && !player.onFoot && player.crashTimer <= 0 && s > -this.inrunLength) {
            const diff = ((this.heading - player.heading) % 360 + 540) % 360 - 180;
            player.heading += diff * Math.min(1, dt * 8);
            const pull = Math.min(1, dt * 6) * t;
            player.x -= this.px * pull; player.z -= this.pz * pull;
        }

        // off the edge: the flight starts
        if (!this.flight && player.airborne && s > -TABLE && s < 4 && Math.abs(t) < DECK_HALF + 1 && player.speed > 8 && !player.gliding && !player.wingsuit) {
            this.flight = { vh: player.speed, vv: player.verticalVelocity, slope: 0 };
        }
        if (this.flight) {
            if (player.airborne && !player.gliding && !player.wingsuit && !player.rocketFlight) {
                // the body and skis are a wing: lift across the flight, drag along it
                const vh = player.speed, vv = player.verticalVelocity, v = Math.hypot(vh, vv);
                const k = player.flipInput !== 0 || player.grabbing ? 0.3 : 1;     // (tricks spoil the wing)
                player.speed = Math.max(0, vh + v * (-JUMP_LIFT * k * vv - JUMP_DRAG * vh) * dt);
                player.verticalVelocity = vv + v * (JUMP_LIFT * k * vh - JUMP_DRAG * vv) * dt;
                this.lastFlight = { vh: player.speed, vv: player.verticalVelocity };
            } else if (!player.airborne) {
                this.landed(s, t);
                this.flight = null;
            } else {
                this.flight = null;         // (the wing or the rocket: not a jump any more)
            }
        }

        // the competition, if one is on
        let compText = '';
        if (this.comp) compText = this.updateCompetition(dt, enter, inRun);

        // what to do here
        let text = '';
        if (compText) {
            text = compText;
        } else if (!raceActive && !this.flight && !player.riding) {
            if (this.onBench) {
                text = `SKI JUMP · K ${this.k} · HS ${this.hs}\nW: GO! · HOLD SPACE, LET GO AT THE EDGE TO SPRING OFF`;
            } else if (this.flight === null && player.skiJumper && s > this.hsS && s < this.end + BLEND && player.speed > 8) {
                text = 'S: BRAKE TO A STOP';
            } else if (onHill && !inRun && player.speed < 3 && !isOpen('skijump')) {
                text = lockedText('skijump');
            } else if (onHill && !inRun && player.speed < 3) {
                text = `SKI JUMP · K ${this.k} · HS ${this.hs}${this.best ? ` · RECORD ${this.best.distance.toFixed(1)} M` : ''}\nENTER: CLIMB UP TO THE START${this.comp ? '' : ` · C: COMPETITION (WIN ${formatChf(PRIZES[0][0])})`}`;
                if (enter) {
                    this.goToStart();
                    text = '';
                } else if (compete && !this.comp) {
                    this.startCompetition();
                    text = '';
                }
            }
        }
        if (this.hint.textContent !== text) {
            this.hint.textContent = text;
            this.hint.style.display = text ? 'block' : 'none';
        }
    }

    // Points as in real competitions: 60 at the K-point, per metre more
    // or less, and the judges' style marks (highest and lowest dropped)
    private score(distance: number, base: number, fell: boolean): JumpResult {
        const meter = this.k >= 100 ? 1.8 : this.k >= 80 ? 2.0 : this.k >= 70 ? 2.2 : 2.4;
        const style = [0, 1, 2, 3, 4].map(() => Math.max(0, Math.min(20, Math.round((base + (Math.random() - 0.5) * 1.4) * 2) / 2)));
        const sorted = style.slice().sort((a, b) => a - b);
        const stylePoints = sorted[1] + sorted[2] + sorted[3];
        const points = distance <= 0 ? 0 : Math.max(0, Math.round((60 + (distance - this.k) * meter + stylePoints) * 10) / 10);
        return { distance, points, style, fell };
    }

    // ---------- THE COMPETITION ----------

    // The rivals' figures (one at a time on the hill)
    setPeople(make: () => Person) {
        this.makePerson = make;
    }

    private startCompetition() {
        const pool = RIVALS.slice().sort(() => Math.random() - 0.5).slice(0, 9);
        const jumpers: Jumper[] = pool.map(([name, nation]) => ({
            name, nation, you: false, rounds: [null, null],
            lift: 0.96 + Math.random() * 0.1, pop: 1.8 + Math.random() * 1.5,
            speed: DESIGN_SPEED - 0.5 + Math.random() * 0.7, steady: 0.9 + Math.random() * 0.1
        }));
        // (you go sixth in the first round)
        const you: Jumper = { name: 'YOU', nation: '', you: true, rounds: [null, null], lift: 1, pop: 0, speed: 0, steady: 1 };
        jumpers.splice(5, 0, you);
        this.comp = { round: 0, order: jumpers.slice(), jumpers, index: 0, wait: 1.5, ghost: null, yourTurn: false, launched: false, over: 0, shown: '' };
        this.drawBoard();
        showTrick(`SKI JUMPING · SUNNEGGA · ROUND 1 OF 2`, 3);
    }

    private total(j: Jumper): number {
        return j.rounds.reduce((sum, r) => sum + (r ? r.points : 0), 0);
    }

    private standings(): Jumper[] {
        return this.comp ? this.comp.jumpers.slice().sort((a, b) => this.total(b) - this.total(a)) : [];
    }

    private recordYou(result: JumpResult) {
        const comp = this.comp!;
        const you = comp.order[comp.index];
        if (!you || !you.you) return;
        you.rounds[comp.round] = result;
        comp.yourTurn = false;
        comp.launched = false;
        comp.index++;
        comp.wait = 3;
        this.drawBoard();
    }

    // One frame of the competition; returns what to show at the bottom
    private updateCompetition(dt: number, enter: boolean, inRun: boolean): string {
        const comp = this.comp!;
        // left the hill: out of the competition
        if (Math.hypot(player.x - this.ex, player.z - this.ez) > 900) {
            this.endCompetition('YOU LEFT THE COMPETITION');
            return '';
        }
        // it's over: the final standings stay up a while
        if (comp.over > 0) {
            comp.over -= dt;
            if (comp.over <= 0) this.endCompetition('');
            this.showPanel();
            return '';
        }
        // ENTER: skip the rivals' jumps up to your turn (or the round's end)
        if (enter && !comp.yourTurn && comp.index < comp.order.length && !comp.order[comp.index].you) {
            if (comp.ghost) {
                const g = comp.ghost;
                if (!g.result) while (!this.airStep(g, 1 / 60)) { /* (fly on) */ }
                g.jumper.rounds[comp.round] = g.result;
                g.phase = 'gone';
                if (this.person) this.person.root.enabled = false;
                comp.ghost = null;
                comp.index++;
            }
            while (comp.index < comp.order.length && !comp.order[comp.index].you) {
                const j = comp.order[comp.index];
                j.rounds[comp.round] = this.rivalJump(j).result;
                comp.index++;
            }
            comp.wait = 0.5;
            this.drawBoard();
        }
        if (comp.ghost) {
            this.updateGhost(comp.ghost, dt);
            if (comp.ghost.phase === 'gone') {
                comp.ghost = null;
                comp.index++;
                comp.wait = 1.2;
            }
        } else if (comp.wait > 0) {
            comp.wait -= dt;
        } else if (comp.index >= comp.order.length) {
            this.nextRound();
        } else {
            const jumper = comp.order[comp.index];
            if (jumper.you) {
                if (!comp.yourTurn) {
                    comp.yourTurn = true;
                    comp.launched = false;
                    showTrick(`YOUR TURN · ROUND ${comp.round + 1}`, 2.5);
                    this.goToStart();
                }
            } else {
                comp.ghost = this.rivalJump(jumper, true);
            }
        }
        // your turn: off the bench and down, but no jump (a fall in the in-run, off the side)
        if (comp.yourTurn) {
            if (!this.onBench && inRun) comp.launched = true;
            if (comp.launched && !inRun && !this.flight && !player.airborne) {
                showTrick('NO JUMP · 0 POINTS', 2.5);
                this.recordYou({ distance: 0, points: 0, style: [0, 0, 0, 0, 0], fell: true });
            }
        }
        this.showPanel();
        const next = comp.order[comp.index];
        if (comp.yourTurn) return '';
        if (next && !next.you && !comp.ghost) return '';
        if (comp.ghost || (next && !next.you)) {
            const yourTurnAhead = comp.order.slice(comp.index).some(j => j.you);
            return `ON THE BENCH: ${comp.ghost?.jumper.name ?? next?.name} (${comp.ghost?.jumper.nation ?? next?.nation})${yourTurnAhead ? '\nENTER: SKIP TO YOUR TURN' : '\nENTER: SKIP TO THE END OF THE ROUND'}`;
        }
        return '';
    }

    private nextRound() {
        const comp = this.comp!;
        if (comp.round === 0) {
            comp.round = 1;
            // the final round: the leader jumps last
            comp.order = this.standings().reverse();
            comp.index = 0;
            comp.wait = 2.5;
            showTrick('FINAL ROUND · THE LEADER JUMPS LAST', 3);
            this.drawBoard();
            return;
        }
        // the end: the podium and the prize money
        const ranked = this.standings();
        const place = ranked.findIndex(j => j.you) + 1;
        const you = ranked[place - 1];
        const prize = PRIZES[place - 1];
        const placeText = ['1ST', '2ND', '3RD'][place - 1] ?? `${place}TH`;
        if (prize) earn(prize[0], prize[1], `SKI JUMPING · ${placeText} PLACE · ${this.total(you).toFixed(1)} PTS`);
        else earn(0, 60, `SKI JUMPING · ${placeText} PLACE`);
        showTrick(place === 1 ? 'YOU WON THE SKI JUMPING!' : `YOU FINISHED ${placeText}`, 5);
        this.fans?.cheerFinish();
        comp.over = 14;
        this.drawBoard();
    }

    private endCompetition(message: string) {
        if (this.comp?.ghost) this.comp.ghost.phase = 'gone';
        if (this.person) this.person.root.enabled = false;
        this.comp = null;
        this.panel.style.display = 'none';
        if (message) showTrick(message, 2.5);
        this.drawBoard();
    }

    // A rival's jump: worked out at once (skipping), or flown for real on
    // the hill (shown: down the in-run, through the air, into the out-run)
    private rivalJump(jumper: Jumper, shown = false): Ghost {
        const speed = jumper.speed + (Math.random() - 0.5) * 0.4;
        const pop = jumper.pop * (0.85 + Math.random() * 0.3);
        const lift = jumper.lift * (0.98 + Math.random() * 0.04);
        const a = TABLE_ANGLE * RAD;
        const air: Flight2D = { s: 0, y: 0, vh: speed * Math.cos(a) + pop * Math.sin(a), vv: -speed * Math.sin(a) + pop * Math.cos(a) };
        const ghost: Ghost = { jumper, phase: shown ? 'inrun' : 'air', s: -this.inrunLength + 1.2, v: speed, air, lift, result: null, time: 0 };
        if (!shown) {
            while (!this.airStep(ghost, 1 / 60)) { /* (fly on) */ }
        }
        return ghost;
    }

    // One step of a rival's flight; true when they touch down (and the result is in)
    private airStep(g: Ghost, dt: number): boolean {
        const f = g.air;
        const v = Math.hypot(f.vh, f.vv);
        f.vh += (-PLAYER_AIR_DRAG * f.vh * f.vh + v * (-JUMP_LIFT * g.lift * f.vv - JUMP_DRAG * f.vh)) * dt;
        f.vv += (-9.81 + v * (JUMP_LIFT * g.lift * f.vh - JUMP_DRAG * f.vv)) * dt;
        f.s += f.vh * dt;
        f.y += f.vv * dt;
        if (f.s < 0.5 || f.y > this.hillAt(f.s)) return false;
        f.y = this.hillAt(f.s);
        const distance = Math.round(this.arcAt(f.s) * 2) / 2;
        const slope = -(this.hillAt(f.s + 1) - this.hillAt(f.s - 1)) / 2;
        const impact = (f.vh * slope + f.vv) / Math.hypot(1, slope);
        const fell = Math.random() < 0.02 || (f.s > this.hsS * 1.05 && Math.random() < 0.5);
        const base = fell ? 9 : 18.6 * g.jumper.steady + 0.9 - Math.max(0, Math.min(4, (-impact - 2.5) * 0.7));
        g.result = this.score(distance, base, fell);
        g.v = Math.hypot(f.vh, f.vv) * 0.9;
        return true;
    }

    // The rival on the hill, frame by frame
    private updateGhost(g: Ghost, dt: number) {
        const comp = this.comp!;
        if (!this.person && this.makePerson) this.person = this.makePerson();
        g.time += dt;
        let s = g.s, y = 0, pitch = 0;
        if (g.phase === 'inrun') {
            // gathering speed down the in-run (a little friction and air)
            const bench = this.inrunAt(-this.inrunLength + 1.2);
            const drop = Math.max(0, bench - this.inrunAt(Math.min(0, g.s)));
            const v = Math.max(1.5, g.air.vh * Math.sqrt(drop / Math.max(1, bench)));
            const slope = (this.inrunAt(g.s - 0.5) - this.inrunAt(g.s + 0.5));
            g.s += v / Math.hypot(1, slope) * dt;
            s = g.s;
            y = this.ey + this.inrunAt(Math.min(0, s));
            pitch = Math.atan(slope) * 180 / Math.PI;
            if (g.s >= 0) g.phase = 'air';
        } else if (g.phase === 'air') {
            if (this.airStep(g, dt)) {
                g.phase = 'out';
                g.jumper.rounds[comp.round] = g.result;
                this.fans?.cheerFinish();
                const r = g.result!;
                showTrick(`${g.jumper.name} (${g.jumper.nation}) · ${r.distance.toFixed(1)} M · ${r.points.toFixed(1)} PTS${r.fell ? ' · FALL' : ''}`, 3);
                this.drawBoard();
                g.s = g.air.s;
            }
            s = g.air.s;
            y = this.ey + g.air.y;
            // (stretched out over the skis, along the flight)
            pitch = Math.atan2(-g.air.vv, g.air.vh) * 180 / Math.PI + 30;
        } else if (g.phase === 'out') {
            // braking to a stop in the out-run (or sliding, after a fall)
            g.v = Math.max(0, g.v - (g.result?.fell ? 6 : 4.5) * dt);
            g.s += g.v * dt;
            s = g.s;
            y = this.ey + this.hillAt(s);
            pitch = Math.atan(-(this.hillAt(s + 0.5) - this.hillAt(s - 0.5))) * 180 / Math.PI;
            if (g.v < 0.5 || s > this.end + BLEND - 5) g.phase = 'gone';
        }
        const person = this.person;
        if (!person) return;
        person.root.enabled = g.phase !== 'gone';
        if (g.phase === 'gone') return;
        const [x, z] = this.at(s, 0);
        const ground = this.ground.surfaceHeight(x, z);
        person.root.setPosition(x, g.phase === 'air' ? Math.max(y, ground) : ground, z);
        this.yaw.setFromEulerAngles(0, this.heading, 0);
        this.tilt.setFromEulerAngles(g.phase === 'out' && g.result?.fell ? 0 : pitch, 0, g.phase === 'out' && g.result?.fell ? 80 : 0);
        person.root.setRotation(this.yaw.mul(this.tilt));
    }

    // The standings, top right
    private showPanel() {
        const comp = this.comp;
        if (!comp) return;
        const ranked = this.standings();
        const rows = ranked.map((j, i) => {
            const last = j.rounds[comp.round] ?? j.rounds[0];
            return `<div class="jump-row${j.you ? ' you' : ''}"><span>${i + 1}</span><span>${j.name}${j.nation ? ` <i>${j.nation}</i>` : ''}</span><span>${last ? `${last.distance.toFixed(1)} m` : ''}</span><b>${this.total(j).toFixed(1)}</b></div>`;
        }).join('');
        const title = comp.over > 0 ? 'FINAL RESULT' : `ROUND ${comp.round + 1} OF 2 · JUMPER ${Math.min(comp.index + 1, comp.order.length)}/${comp.order.length}`;
        const html = `<div class="jump-title">SKI JUMPING · SUNNEGGA</div><div class="jump-sub">${title} · K ${this.k}</div>${rows}`;
        if (html !== comp.shown) {
            comp.shown = html;
            this.panel.innerHTML = html;
        }
        this.panel.style.display = 'block';
    }

    // Touched down: how far, how well
    private landed(s: number, t: number) {
        if (s < 1 || Math.abs(t) > this.half(Math.max(0, s)) + 12) return;       // (not on the landing hill)
        const distance = Math.round(this.arcAt(s) * 2) / 2;
        const fell = player.crashTimer > 0;
        // how hard (into the hill's surface)
        const slope = -(this.hillAt(s + 1) - this.hillAt(s - 1)) / 2;
        const impact = (this.lastFlight.vh * slope + this.lastFlight.vv) / Math.hypot(1, slope);
        let base = fell ? 9 : 19 - Math.max(0, Math.min(5, (-impact - 2.5) * 0.7));
        if (player.landedRotation % 360 !== 0) base -= 6;                 // (landed backwards)
        const result = this.score(distance, base, fell);
        const points = result.points;
        this.results.push(result);
        // your jump in the competition
        const comp = this.comp;
        if (comp && comp.yourTurn) this.recordYou(result);
        this.jumps++;
        let record = '';
        if (!fell && (!this.best || distance > this.best.distance)) {
            this.best = result;
            record = ' · HILL RECORD!';
            try { localStorage.setItem('alpine.skiJump.best', JSON.stringify(result)); } catch { /* (private mode) */ }
        }
        this.drawBoard();
        this.fans?.cheerFinish();
        // (a friend's challenge: did you fly further?)
        const f = this.friend;
        const versus = f ? (!fell && distance > f.score ? ` · YOU BEAT ${f.name.toUpperCase()}!` : ` · ${f.name.toUpperCase()}: ${f.score.toFixed(1)} M`) : '';
        showTrick(`${distance.toFixed(1)} M · ${points.toFixed(1)} POINTS${fell ? ' · FALL' : distance >= this.hs ? ' · HILL SIZE!' : distance >= this.k ? ' · BEYOND K!' : ''}${record}${versus}`, 4.5);
        if (!fell) offerChallenge({ kind: 'hill', id: 'hill', name: '', score: distance, ghost: null }, 12);
    }
}

// The box round each lift line and lake (minX, minZ, maxX, maxZ), worked out once
type Box = [number, number, number, number];
let boxCache: { lifts: { lift: { points: Point[] }; box: Box }[]; water: { water: { outer: Point[] }; box: Box }[] } | null = null;
function blockBoxes(lifts: { points: Point[]; underground?: boolean }[], water: { outer: Point[] }[]) {
    const box = (pts: Point[]): Box => {
        const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, z] of pts) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], z); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], z); }
        return b;
    };
    boxCache ??= {
        lifts: lifts.filter(l => !l.underground).map(lift => ({ lift, box: box(lift.points) })),
        water: water.map(w => ({ water: w, box: box(w.outer) }))
    };
    return boxCache;
}

// The buildings (their first corner) in squares, to find the near ones at once
const BUILDING_CELL = 40;
let cellCache: Map<number, Point[]> | null = null;
function buildingCells(buildings: { outline: Point[] }[]): Map<number, Point[]> {
    if (cellCache) return cellCache;
    cellCache = new Map();
    for (const { outline } of buildings) {
        const key = Math.floor(outline[0][0] / BUILDING_CELL) * 100000 + Math.floor(outline[0][1] / BUILDING_CELL);
        const list = cellCache.get(key);
        if (list) list.push(outline[0]); else cellCache.set(key, [outline[0]]);
    }
    return cellCache;
}

function segmentDistance(x: number, z: number, a: Point, b: Point): number {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

function inside(polygon: Point[], x: number, z: number): boolean {
    let yes = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, zi] = polygon[i], [xj, zj] = polygon[j];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) yes = !yes;
    }
    return yes;
}

function nearOutline(polygon: Point[], x: number, z: number, r: number): boolean {
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) if (segmentDistance(x, z, polygon[j], polygon[i]) < r) return true;
    return false;
}
