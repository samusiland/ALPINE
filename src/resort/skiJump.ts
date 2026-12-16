import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen } from '../menu';
import { showTrick } from '../hud';
import { canvasTexture } from '../liftTextures';
import { applyMountainLight } from './terrainMaterial.ts';
import { RaceFans } from './raceFans.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// THE SKI JUMP (an event hill at Sunnegga)
// Not a permanent part of Zermatt: a temporary competition hill, as
// resorts build for a jumping event. A scaffold in-run on the open slope
// east of Sunnegga, above the Leisee, and a landing hill built up of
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

// Where: the slope above the Leisee, east of Sunnegga, facing down to the
// south-west (the search below fits the hill to the real ground there)
const SITE = { x: 4085, z: -5901, heading: -46 };

const RAD = Math.PI / 180;
const INRUN_ANGLE = 35;          // degrees, the steep straight of the in-run
const TABLE_ANGLE = 10;          // the take-off table points 10° down
const TABLE = 6.5;               // metres of table before the edge
const CURVE = 24;                // metres (across the map) of the curve between them
const INRUN_DROP = 40;           // metres from the start bench down to the edge
const PLATFORM = 5;              // metres of start platform behind the bench
const DECK_HALF = 1.5;           // half width of the in-run's track
const PLATFORM_HALF = 3;
const STEP = 2.4;                // the landing hill starts this far below the edge
const DESIGN_SPEED = 24;         // m/s off the edge, the flight the hill is shaped round
const DESIGN_POP = 2.5;          // m/s: the jumper's spring off the table (SPACE)
const OUT_SLOPE = 0;             // the out-run's fall (rise per metre): level, to slow down on
const OUTRUN = 70;               // metres of flat out-run
const BLEND = 45;                // metres where it runs back into the natural slope
const CLEAR = 0.6;               // the landing hill's snow is at least this deep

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
    private keys = { enter: false, go: false };
    private onBench = false;          // sitting on the start bench, waiting to go (W)
    private flight: { vh: number; vv: number; slope: number } | null = null;
    private lastFlight = { vh: 0, vv: 0 };
    private results: JumpResult[] = [];
    private best: JumpResult | null = null;
    private board: { canvas: HTMLCanvasElement; texture: pc.Texture } | null = null;
    private near = false;
    private jumps = 0;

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
        // the K-point: where the flight is 37° steep (or at most 100 m out)
        let kI = traj.length - 2;
        for (let i = 4; i < traj.length - 1; i++) if (-slopeOf(traj, i) >= Math.tan(37 * RAD) || i * STEP_S >= 100) { kI = i; break; }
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
        for (let turn = -8; turn <= 8; turn += 4) {
            const h = (SITE.heading + turn) * RAD, dx = Math.sin(h), dz = Math.cos(h);
            for (let shift = -40; shift <= 90; shift += 5) {
                const ox = SITE.x + dx * shift, oz = SITE.z + dz * shift;
                const fit = this.fit(ox, oz, dx, dz, (x, z) => g.baseHeight(x, z));
                if (!fit) continue;
                if (!best || fit.score < best.score) best = { score: fit.score, ox, oz, h: SITE.heading + turn };
            }
        }
        const chosen = best ?? { ox: SITE.x, oz: SITE.z, h: SITE.heading, score: 0 };
        const h = chosen.h * RAD;
        this.dx = Math.sin(h); this.dz = Math.cos(h);
        this.px = this.dz; this.pz = -this.dx;
        this.ex = chosen.ox; this.ez = chosen.oz;

        // groomed (no drifts, no erosion's ridges), then the exact height
        const line: Point[] = [];
        for (let s = -this.inrunLength - PLATFORM - 10; s <= this.end + BLEND; s += 8) line.push(this.at(s, 0));
        g.markVillage(line, 34);
        const fit = this.fit(this.ex, this.ez, this.dx, this.dz, (x, z) => g.landHeight(x, z))
            ?? this.fit(this.ex, this.ez, this.dx, this.dz, (x, z) => g.landHeight(x, z), true)!;
        this.ey = fit.edge;

        // the landing hill: snow
        const reach = 40;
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

    // How high the edge must be for the hill to sit on (not in) the
    // ground at (ox, oz), and how much snow that takes; null: in the way
    // of something
    private fit(ox: number, oz: number, dx: number, dz: number, land: (x: number, z: number) => number, force = false): { edge: number; score: number } | null {
        const px = dz, pz = -dx;
        const at = (s: number, t: number): Point => [ox + dx * s + px * t, oz + dz * s + pz * t];
        let edge = -Infinity;
        const samples: [number, number, number][] = [];       // s, t, land
        for (let s = -this.inrunLength - PLATFORM; s <= this.end; s += 4) {
            const ts = s < 0 ? [-PLATFORM_HALF, 0, PLATFORM_HALF] : [-this.half(s), -this.half(s) / 2, 0, this.half(s) / 2, this.half(s)];
            for (const t of ts) {
                const [x, z] = at(s, t);
                if (!force && this.blocked(x, z)) return null;
                const h = land(x, z);
                samples.push([s, t, h]);
                // (the in-run at least 1.5 m clear of the ground; the hill's snow CLEAR deep)
                const need = s < 0 ? h + 1.5 - this.inrunAt(s) : h + CLEAR - this.hillAt(s);
                edge = Math.max(edge, need);
            }
        }
        // the space beside it (judges, board, fans) clear too
        for (let s = 0; s <= this.end; s += 10) for (const t of [-34, 30]) {
            const [x, z] = at(s, t);
            if (!force && this.blocked(x, z)) return null;
        }
        let fill = 0;
        for (const [s, , h] of samples) fill += s < 0 ? 0.3 * (edge + this.inrunAt(s) - h) : edge + this.hillAt(s) - h;
        return { edge, score: fill / samples.length + 0.02 * Math.max(0, edge - land(ox, oz)) ** 2 };
    }

    private blocked(x: number, z: number): boolean {
        const r = this.ground.resort;
        for (const lift of r.lifts) {
            if (lift.underground) continue;
            for (let i = 1; i < lift.points.length; i++) if (segmentDistance(x, z, lift.points[i - 1], lift.points[i]) < 25) return true;
        }
        for (const b of r.buildings) {
            const [bx, bz] = b.outline[0];
            if (Math.abs(bx - x) < 40 && Math.abs(bz - z) < 40 && Math.hypot(bx - x, bz - z) < 22) return true;
        }
        for (const w of r.water) if (inside(w.outer, x, z) || nearOutline(w.outer, x, z, 12)) return true;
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
        let fill: number;
        if (at <= half) {
            fill = top - g.landHeight(x, z);
        } else {
            const [ex, ez] = this.at(sc, Math.sign(t) * half);
            const edge = Math.max(0, top - g.landHeight(ex, ez));
            const side = 3 + edge * 1.3;
            if (at > half + side) return 0;
            fill = edge * (1 - smooth((at - half) / side));
            // (the bank's foot meets the ground: never below it)
            fill = Math.max(0, fill + (g.landHeight(ex, ez) - g.landHeight(x, z)) * (1 - smooth((at - half) / side)));
        }
        // behind the knoll (under the table): a short bank down to the ground
        if (s < 0) fill = Math.max(0, fill) * smooth((s + 8) / 8);
        // the end of the out-run: back into the natural slope
        if (s > this.end) fill *= 1 - smooth((s - this.end) / BLEND);
        return fill;
    }

    // ---------- DRAWING IT (once the mountain's light exists) ----------

    build(macro: MacroMaps) {
        const g = this.ground;
        const snow = new MeshBuilder(), b = new MeshBuilder();

        // the landing hill's snow, finer than the terrain, with its lines
        const sFrom = -8, sTo = this.end + BLEND;
        const reach = 30;
        const rowsS: number[] = [];
        for (let s = sFrom; s <= sTo; s += s < this.outStart ? 0.5 : 1.5) rowsS.push(s);
        const cols = Math.ceil(reach * 2 / 1);
        const lineColor = (s: number, t: number): RGB => {
            if (s < 0 || Math.abs(t) > this.half(s)) return SNOW;
            const d = this.arcAt(s);
            const nearK = Math.abs(d - this.k), nearHs = Math.abs(d - this.hs);
            if (nearK < 0.3) return K_LINE;
            if (nearHs < 0.25) return HS_LINE;
            if (d < this.k * 0.5 || d > this.hs + 2) return SNOW;
            const m5 = Math.abs(d - Math.round(d / 5) * 5);
            if (m5 < 0.12) return Math.round(d / 5) % 2 === 0 ? LINE_10 : LINE_5;
            return SNOW;
        };
        snow.addSurface(rowsS.length - 1, cols, (r, c) => {
            const s = rowsS[r], t = -reach + c * 2 * reach / cols;
            const [x, z] = this.at(s, t);
            return [x, Math.max(g.snowHeight(x, z), g.drawnHeight(x, z)) + 0.05, z];
        }, {
            facing: [0, 1, 0],
            color: (r, c) => lineColor(rowsS[r], -reach + c * 2 * reach / cols),
            // (only where there is built snow, or close by)
            skip: (r, c) => {
                const s = rowsS[r], t = -reach + (c + 0.5) * 2 * reach / cols;
                const [x, z] = this.at(s, t);
                return this.snowFill(x, z) < 0.01 && Math.abs(t) > this.half(Math.max(0, s)) + 2;
            }
        });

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

        this.buildDistanceBoards(macro);
        this.buildBanners(macro);
        this.buildBoard(boardAt);
        this.fans = new RaceFans(g, macro);

        // on screen: what to do here
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.repeat || isMenuOpen()) return;
            if (event.key === 'Enter') this.keys.enter = true;
            const k = event.key.toLowerCase();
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

    private sideOf(s: number, sign: number): number {
        const [x, z] = this.at(s, sign * this.half(s));
        const edge = Math.max(0, this.ey + this.hillAt(s) - this.ground.landHeight(x, z));
        return 3 + edge * 1.3;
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
            const v0 = 1 - Math.floor(i / columns) / rows, v1 = v0 - 1 / rows;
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
        for (let s = this.hsS + 8; s <= this.end - 2; s += 7) {
            for (const side of [-1, 1]) {
                const t = side * (this.half(s) + 0.6);
                const [x0, z0] = this.at(s - 2.9, t), [x1, z1] = this.at(s + 2.9, t);
                const y0 = this.ground.surfaceHeight(x0, z0), y1 = this.ground.surfaceHeight(x1, z1);
                const v = n++ % 2 ? 0.5 : 0;
                b.addSurface(1, 1, (r, c) => [c ? x1 : x0, (c ? y1 : y0) + 0.1 + r * 0.9, c ? z1 : z0], {
                    color: () => WHITE, facing: [-this.px * side, 0, -this.pz * side],
                    uv: (r, c) => [side > 0 ? 1 - c : c, r ? 1 - v : 0.5 - v]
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
                }, { color: () => WHITE, facing: [-this.dx * face, 0, -this.dz * face], uv: (r, c) => [face < 0 ? c : 1 - c, r ? 1 : 0.5] });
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

    update(dt: number, raceActive: boolean) {
        const enter = this.keys.enter, go = this.keys.go;
        this.keys.enter = false;
        this.keys.go = false;
        if (!this.hint) return;
        const [s, t] = this.frame(player.x, player.z);
        const inRun = s <= 0.3 && s >= -this.inrunLength - PLATFORM && Math.abs(t) <= PLATFORM_HALF + 0.5
            && player.y > this.ey + this.inrunAt(Math.min(0, s)) - 1.5;
        const onHill = s > -10 && s < this.end + BLEND && Math.abs(t) < this.half(Math.max(0, s)) + 20;
        const close = Math.hypot(player.x - this.ex, player.z - this.ez) < 600;

        // the fans: there while you're near
        if (close && !this.near && this.fans) {
            const line: Point[] = [], along: number[] = [], halves: number[] = [];
            for (let ds = this.kS; ds <= this.end; ds += 6) { line.push(this.at(ds, 0)); along.push(ds - this.kS); halves.push(this.half(ds) + 1); }
            this.fans.place({ line, along, halves, length: along[along.length - 1] });
        } else if (!close && this.near) this.fans?.clear();
        this.near = close;
        if (close) this.fans?.update(dt);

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

        // what to do here
        let text = '';
        if (!raceActive && !this.flight && !player.riding) {
            if (this.onBench) {
                text = `SKI JUMP · K ${this.k} · HS ${this.hs}\nW: GO! · HOLD SPACE, LET GO AT THE EDGE TO SPRING OFF`;
            } else if (this.flight === null && player.skiJumper && s > this.hsS && s < this.end + BLEND && player.speed > 8) {
                text = 'S: BRAKE TO A STOP';
            } else if (onHill && !inRun && player.speed < 3) {
                text = `SKI JUMP · K ${this.k} · HS ${this.hs}${this.best ? ` · RECORD ${this.best.distance.toFixed(1)} M` : ''}\nENTER: CLIMB UP TO THE START`;
                if (enter) {
                    this.goToStart();
                    text = '';
                }
            }
        }
        if (this.hint.textContent !== text) {
            this.hint.textContent = text;
            this.hint.style.display = text ? 'block' : 'none';
        }
    }

    // Touched down: how far, how well
    private landed(s: number, t: number) {
        if (s < 1 || Math.abs(t) > this.half(Math.max(0, s)) + 12) return;       // (not on the landing hill)
        const distance = Math.round(this.arcAt(s) * 2) / 2;
        const fell = player.crashTimer > 0;
        // how hard (into the hill's surface)
        const slope = -(this.hillAt(s + 1) - this.hillAt(s - 1)) / 2;
        const impact = (this.lastFlight.vh * slope + this.lastFlight.vv) / Math.hypot(1, slope);
        const meter = this.k >= 100 ? 1.8 : this.k >= 80 ? 2.0 : this.k >= 70 ? 2.2 : 2.4;
        let base = fell ? 9 : 19 - Math.max(0, Math.min(5, (-impact - 2.5) * 0.7));
        if (player.landedRotation % 360 !== 0) base -= 6;                 // (landed backwards)
        const style = [0, 1, 2, 3, 4].map(() => Math.max(0, Math.min(20, Math.round((base + (Math.random() - 0.5) * 1.4) * 2) / 2)));
        const sorted = style.slice().sort((a, b) => a - b);
        const stylePoints = sorted[1] + sorted[2] + sorted[3];
        const points = Math.max(0, Math.round((60 + (distance - this.k) * meter + stylePoints) * 10) / 10);
        const result: JumpResult = { distance, points, style, fell };
        this.results.push(result);
        this.jumps++;
        let record = '';
        if (!fell && (!this.best || distance > this.best.distance)) {
            this.best = result;
            record = ' · HILL RECORD!';
            try { localStorage.setItem('alpine.skiJump.best', JSON.stringify(result)); } catch { /* (private mode) */ }
        }
        this.drawBoard();
        this.fans?.cheerFinish();
        showTrick(`${distance.toFixed(1)} M · ${points.toFixed(1)} POINTS${fell ? ' · FALL' : distance >= this.hs ? ' · HILL SIZE!' : distance >= this.k ? ' · BEYOND K!' : ''}${record}`, 4.5);
    }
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
