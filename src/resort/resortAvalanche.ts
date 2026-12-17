import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { player, placePlayer } from '../player';
import { stowSkis } from '../skier';
import { showTrick, showHint, setFade } from '../hud';
import { offPisteAmount, pisteAt } from '../world/ground';
import { career, earn, formatChf, spend } from '../career';
import { avalancheDanger, hasKit, RESCUE_PRICE } from '../avalanche';
import { playWhumpf, setAvalancheSound } from '../audio';
import { snapCamera } from '../camera';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// AVALANCHES (the danger level and the kit: avalanche.ts)
// Skiing steep powder (over 30°) away from the pistes can break the
// snowpack: a "whumpf", a crack across the slope above you, and the
// slab slides. It's a river of snow: a row of streams side by side,
// each running down the fall line, faster on steep ground, slower on
// gentle ground, until it stops in a pile of lumpy debris. A powder
// cloud boils up from its front.
//
// Caught in it (it reaches you): you're swept along and buried where it
// stops. With a transceiver you're found and dug out quickly; without
// one, the rescue helicopter searches and flies you down to Zermatt
// (and charges for it). Ski out to the side and you get away.
// --------------------------------------------------

const STEEP = 30;                   // degrees: the slopes that slide
const LOWEST = 1900;                // metres: lower down, forest and old snow hold it
// chance a second of skiing a steep powder slope sets one off, by danger level
const RATE = [0, 0.0006, 0.002, 0.006, 0.014, 0.03];
const LANDING = [0, 0.02, 0.06, 0.14, 0.25, 0.4];  // ...and landing a jump (1 s in the air) on one
const COOLDOWN = 90;                // seconds between two (the slope above has gone)
const G = 9.81;
const MU = 0.4;                     // the flowing snow's friction: it stops on slopes under about 22°
const DRAG = 0.0042;                // ...and its drag: about 30 m/s at most on a steep slope
const BODY = 28;                    // metres of flowing snow behind each stream's front
const SAMPLE = 3;                   // metres between the points of a stream's path
const ROWS = 56;                    // the debris mesh: rows along each stream (closer together at the pile)
const BLOCKS = 16;                  // chunks of hard snow in the pile, for each stream
const SUB = 3;                      // the debris mesh: columns from one stream to the next
const CARRIED = 6;                  // seconds swept along at most, before it buries you
const RESCUE_KIT = 6;               // seconds buried, with a transceiver
const RESCUE_SEARCH = 10;           // ...without
const CLOSE_CALL = 35;              // metres: it passed you this close, you got away
const FORGET_FAR = 3000;            // metres away: its debris is cleared away
const FORGET_AFTER = 900;           // seconds

// the powder cloud
const PUFFS = 1400;
const PUFF_LIFE = 6;

interface Stream {
    x: number; z: number;           // its front
    dx: number; dz: number;         // which way it runs
    v: number;                      // m/s
    delay: number;                  // seconds until the crack reaches it
    path: number[];                 // x, z, x, z... from the crown to the front
    walked: number;                 // metres since the last path point
    stopped: boolean;
    emit: number;
}

interface Puff {
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    age: number; life: number; size: number; growth: number; opacity: number;
}

interface Slide {
    streams: Stream[];
    crown: { x: number; z: number }[];
    depth: number;                  // the slab's thickness (m)
    age: number;
    closest: number;                // metres: how close it came to you
    caughtYou: boolean;
    blocks: pc.Entity | null;       // the lumps of snow in the pile (once it has stopped)
    mesh: pc.Mesh;
    instance: pc.MeshInstance;
    entity: pc.Entity;
    redraw: number;
}

export class ResortAvalanche {
    private readonly ground: ResortGround;
    private readonly rescueSpot: () => { x: number; z: number; heading: number };
    private slide: Slide | null = null;
    private cooldown = 20;
    private check = 0;
    private airClock = 0;
    private wasAirborne = false;
    // you in it: carried by a stream, then buried
    private caught: Stream | null = null;
    private buried = -1;            // seconds buried (-1: not)
    private carried = 0;
    private restX = 0;
    private restZ = 0;
    private debrisMaterial: pc.StandardMaterial;
    private readonly puffs: Puff[] = [];
    private nextPuff = 0;
    private puffMesh: pc.Mesh;
    private readonly puffPositions = new Float32Array(PUFFS * 12);
    private readonly puffColors = new Uint8Array(PUFFS * 16);
    private top: number[] = [];                  // the debris sheet's thickness at each point
    private sheet: number[] = [];                // ...and the points themselves
    private columns = 0;                         // ...in rows of this many

    constructor(ground: ResortGround, rescueSpot: () => { x: number; z: number; heading: number }, macro: MacroMaps) {
        this.ground = ground;
        this.rescueSpot = rescueSpot;
        const m = new pc.StandardMaterial();
        m.diffuse = new pc.Color(1, 1, 1);
        m.diffuseVertexColor = true;
        m.useMetalness = true;
        m.metalness = 0;
        m.gloss = 0.25;
        // (lit like the mountain's own snow, in its sun and shadow; and
        // drawn just in front of the snow it lies on, never through it)
        m.depthBias = -4;
        m.slopeDepthBias = -4;
        applyMountainLight(m, macro);
        m.update();
        this.debrisMaterial = m;
        this.puffMesh = this.createCloud();
    }

    // ---------- SETTING ONE OFF ----------

    // How steep the slope is here, in degrees, and which way is up
    private slope(x: number, z: number) {
        const g = this.ground, e = 4;
        const gx = (g.surfaceHeight(x + e, z) - g.surfaceHeight(x - e, z)) / (2 * e);
        const gz = (g.surfaceHeight(x, z + e) - g.surfaceHeight(x, z - e)) / (2 * e);
        const steep = Math.hypot(gx, gz);
        return { angle: Math.atan(steep) * 180 / Math.PI, gx, gz, steep };
    }

    // Can this spot slide: steep, high, powder, away from the pistes
    private slidesHere(x: number, z: number): number {
        if (this.ground.surfaceHeight(x, z) < LOWEST) return 0;
        if (offPisteAmount(x, z) < 0.7 || pisteAt(x, z)) return 0;
        const { angle } = this.slope(x, z);
        if (angle < STEEP) return 0;
        return 0.35 + Math.min(1, (angle - STEEP) / 12) * 0.65;
    }

    private watch(dt: number, racing: boolean) {
        this.cooldown -= dt;
        const skiing = !player.riding && !player.onFoot && !player.gliding && player.sliding < 0 && !racing;
        // (a landing: how long you were in the air)
        let landed = 0;
        if (player.airborne) this.airClock += dt;
        else if (this.wasAirborne) landed = this.airClock;
        if (!player.airborne) this.airClock = 0;
        this.wasAirborne = player.airborne;
        if (!skiing || this.slide || this.cooldown > 0 || player.airborne) return;
        const danger = avalancheDanger();
        if (landed > 0.6) {
            const here = this.slidesHere(player.x, player.z);
            if (here && Math.random() < LANDING[danger] * here * Math.min(1.5, landed)) { this.trigger(); return; }
        }
        this.check -= dt;
        if (this.check > 0) return;
        this.check = 0.25;
        if (player.speed < 4) return;
        const here = this.slidesHere(player.x, player.z);
        if (here && Math.random() < RATE[danger] * here * 0.25) this.trigger();
    }

    // ---------- FOR THE RESCUES (resort/avalancheRescue.ts) ----------

    // Could a slab break here (steep powder, high, off the pistes)?
    canSlide(x: number, z: number): boolean {
        return !this.slide && this.slidesHere(x, z) > 0;
    }

    // Could a slab break here at all (whether or not one is down now)?
    slopeCanBreak(x: number, z: number): boolean {
        return this.slidesHere(x, z) > 0;
    }

    // Is a slide still running? Where did each of its streams stop (its
    // path, crown to front)? null: no slide
    slideState(): { running: boolean; paths: number[][] } | null {
        if (!this.slide) return null;
        return { running: this.running(), paths: this.slide.streams.map(s => s.path.concat([s.x, s.z])) };
    }

    // The slab breaks: the crack opens across the slope above you
    trigger(x = player.x, z = player.z, message = 'AVALANCHE! SKI OUT TO THE SIDE!') {
        if (this.slide) this.clear();
        const danger = avalancheDanger();
        const { gx, gz, steep } = this.slope(x, z);
        const ux = gx / (steep || 1), uz = gz / (steep || 1);          // uphill
        const px = -uz, pz = ux;                                        // across the slope
        const back = 30 + Math.random() * 20;
        const cx = x + ux * back, cz = z + uz * back;
        const width = 55 + danger * 12 + Math.random() * 30;
        const count = Math.max(8, Math.min(24, Math.round(width / 5)));
        const streams: Stream[] = [];
        const crown: { x: number; z: number }[] = [];
        for (let i = 0; i < count; i++) {
            const across = (i / (count - 1) - 0.5) * width;
            const edge = across / (width / 2);
            // (the crown bows down at its ends, as real ones do)
            const sx = cx + px * across - ux * edge * edge * 10;
            const sz = cz + pz * across - uz * edge * edge * 10;
            crown.push({ x: sx, z: sz });
            const s = this.slope(sx, sz);
            const l = s.steep || 1;
            streams.push({
                x: sx, z: sz, dx: -s.gx / l, dz: -s.gz / l, v: 3,
                delay: Math.abs(across) / 45, path: [sx, sz], walked: 0, stopped: false, emit: 0
            });
        }
        const mesh = new pc.Mesh(app.graphicsDevice);
        const instance = new pc.MeshInstance(mesh, this.debrisMaterial);
        const entity = new pc.Entity('Avalanche debris');
        entity.addComponent('render', { meshInstances: [instance], castShadows: true, receiveShadows: true });
        app.root.addChild(entity);
        this.slide = {
            streams, crown, depth: 0.6 + danger * 0.12 + Math.random() * 0.3,
            age: 0, closest: Infinity, caughtYou: false, blocks: null, mesh, instance, entity, redraw: 0
        };
        this.cooldown = COOLDOWN;
        playWhumpf();
        showTrick(message, 4);
        console.log(`ALPINE: avalanche at ${Math.round(x)}, ${Math.round(z)}: ${Math.round(width)} m wide, danger ${danger}`);
    }

    // ---------- THE SLIDE ----------

    private flow(dt: number) {
        const slide = this.slide!;
        slide.age += dt;
        const g = this.ground;
        this.spread(dt);
        for (const s of slide.streams) {
            if (s.stopped) continue;
            if (s.delay > 0) { s.delay -= dt; continue; }
            const t = this.slope(s.x, s.z);
            // turn towards the fall line (it follows gullies, round bumps)
            if (t.steep > 0.02) {
                const fx = -t.gx / t.steep, fz = -t.gz / t.steep;
                const k = Math.min(1, dt * 2.5);
                s.dx += (fx - s.dx) * k;
                s.dz += (fz - s.dz) * k;
                const l = Math.hypot(s.dx, s.dz) || 1;
                s.dx /= l; s.dz /= l;
            }
            // (gravity along the slope it runs down, friction, drag)
            const along = -(t.gx * s.dx + t.gz * s.dz);
            const sin = along / Math.sqrt(1 + along * along), cos = 1 / Math.sqrt(1 + along * along);
            s.v = Math.max(0, s.v + (G * (sin - MU * cos) - DRAG * s.v * s.v) * dt);
            // (and none runs on for more than a minute: on a long gentle
            // slope a stream could otherwise creep along for ever)
            if ((s.v < 0.5 && slide.age > 3) || slide.age > 60) { s.stopped = true; continue; }
            const step = s.v * dt;
            s.x += s.dx * step;
            s.z += s.dz * step;
            s.walked += step;
            if (s.walked >= SAMPLE) { s.walked = 0; s.path.push(s.x, s.z); }
            // the powder cloud boils up from the fast front
            if (s.v > 6) {
                s.emit += dt * s.v * 0.6;
                while (s.emit >= 1) {
                    s.emit--;
                    this.puff(s.x + (Math.random() - 0.5) * 6, g.surfaceHeight(s.x, s.z) + 3, s.z + (Math.random() - 0.5) * 6,
                        s.dx * s.v * 0.55 + (Math.random() - 0.5) * 4, 2 + Math.random() * 4, s.dz * s.v * 0.55 + (Math.random() - 0.5) * 4,
                        Math.min(1, s.v / 25));
                }
            }
        }
    }

    // Streams side by side don't run into each other: the snow between
    // them pushes them apart (so it spreads out where it slows down,
    // instead of all draining into one line)
    private spread(dt: number) {
        const slide = this.slide!, list = slide.streams;
        const apart = Math.hypot(slide.crown[1].x - slide.crown[0].x, slide.crown[1].z - slide.crown[0].z) * 0.75;
        const k = Math.min(1, dt * 3);
        for (let i = 0; i < list.length - 1; i++) {
            const a = list[i], b = list[i + 1];
            if (a.stopped && b.stopped) continue;
            // across their way (each keeps its own side, as along the crown)
            let qx = (a.dz + b.dz), qz = -(a.dx + b.dx);
            const ql = Math.hypot(qx, qz) || 1;
            qx /= ql; qz /= ql;
            const across = (b.x - a.x) * qx + (b.z - a.z) * qz;
            if (across >= apart) continue;
            const push = (apart - across) / 2 * k;
            if (!a.stopped) { a.x -= qx * push; a.z -= qz * push; }
            if (!b.stopped) { b.x += qx * push; b.z += qz * push; }
        }
    }

    private running(): boolean {
        return !!this.slide && this.slide.streams.some(s => !s.stopped);
    }

    // ---------- YOU IN IT ----------

    // Does a moving stream (or the gap between two) reach you?
    private reaches(): Stream | null {
        const slide = this.slide!;
        const list = slide.streams;
        const spacing = Math.hypot(slide.crown[1].x - slide.crown[0].x, slide.crown[1].z - slide.crown[0].z);
        const reach = spacing / 2 + 3;
        let best: Stream | null = null, bestD = Infinity;
        const test = (ax: number, az: number, bx: number, bz: number, s: Stream) => {
            const sx = bx - ax, sz = bz - az, l2 = sx * sx + sz * sz || 1;
            const t = Math.max(0, Math.min(1, ((player.x - ax) * sx + (player.z - az) * sz) / l2));
            const d = Math.hypot(player.x - ax - sx * t, player.z - az - sz * t);
            if (d < bestD) { bestD = d; best = s; }
        };
        for (let i = 0; i < list.length; i++) {
            const s = list[i];
            if (s.stopped || s.delay > 0 || s.v < 2) continue;
            test(s.x - s.dx * BODY, s.z - s.dz * BODY, s.x, s.z, s);
            const n = list[i + 1];
            if (n && !n.stopped && n.delay <= 0 && Math.hypot(n.x - s.x, n.z - s.z) < spacing * 2.2) {
                const mx = (s.x + n.x) / 2, mz = (s.z + n.z) / 2;
                test(mx - s.dx * BODY, mz - s.dz * BODY, mx, mz, s);
            }
        }
        slide.closest = Math.min(slide.closest, bestD);
        return bestD < reach ? best : null;
    }

    private carry(dt: number) {
        const s = this.caught!;
        if (player.riding) { this.caught = null; return; }           // (moved away: the map, a restart)
        if (this.buried < 0) {
            // tumbling along inside it
            player.x = s.x - s.dx * 4;
            player.z = s.z - s.dz * 4;
            player.y = this.ground.surfaceHeight(player.x, player.z) + 0.4;
            player.heading = Math.atan2(s.dx, s.dz) * 180 / Math.PI;
            player.speed = 0;               // (not your speed: no top-speed records in it)
            player.airborne = false;
            player.crashTimer = Math.max(player.crashTimer, 1.5);
            this.carried += dt;
            if (s.stopped || !this.running() || this.carried > CARRIED || s.v < 4 && this.carried > 2) {
                this.buried = 0;
                this.restX = player.x; this.restZ = player.z;
                showTrick('BURIED', 3);
                showHint(hasKit() ? 'YOUR TRANSCEIVER IS SENDING · RESCUERS ARE ON THEIR WAY' : 'NO TRANSCEIVER · THE RESCUE HELICOPTER IS SEARCHING FOR YOU');
            }
            return;
        }
        this.buried += dt;
        player.speed = 0;
        player.x = this.restX; player.z = this.restZ;
        player.y = this.ground.surfaceHeight(player.x, player.z);
        player.crashTimer = Math.max(player.crashTimer, 1);
        setFade(Math.min(0.94, this.buried * 1.2));
        const wait = hasKit() ? RESCUE_KIT : RESCUE_SEARCH;
        if (this.buried < wait) return;
        // found
        showHint('');
        setFade(0);
        this.caught = null;
        this.buried = -1;
        if (hasKit()) {
            placePlayer(player.x, player.z, player.heading, false);
            stowSkis(false);
            showTrick('DUG OUT · YOUR TRANSCEIVER SAVED YOU', 4);
        } else {
            const paid = Math.min(career.chf, RESCUE_PRICE);
            spend(paid);
            const spot = this.rescueSpot();
            placePlayer(spot.x, spot.z, spot.heading, true);
            showTrick(`FOUND BY THE RESCUE HELICOPTER · FLOWN TO ZERMATT · ${formatChf(paid)}`, 5);
        }
        snapCamera();
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, racing: boolean) {
        if (dt <= 0) return;
        this.watch(dt, racing);
        const slide = this.slide;
        if (slide) {
            if (this.running()) {
                this.flow(dt);
                if (!this.caught && !slide.caughtYou && !player.riding && !player.gliding && player.y - this.ground.surfaceHeight(player.x, player.z) < 3) {
                    const s = this.reaches();
                    if (s) {
                        this.caught = s;
                        slide.caughtYou = true;
                        this.carried = 0;
                        showTrick('CAUGHT IN THE AVALANCHE', 3);
                    }
                }
                slide.redraw -= dt;
                if (slide.redraw <= 0) { slide.redraw = 0.15; this.buildDebris(); }
                if (!this.running()) {
                    this.buildDebris();
                    this.buildBlocks();
                    if (!slide.caughtYou && slide.closest < CLOSE_CALL) earn(0, 40, 'YOU OUTRAN THE AVALANCHE');
                }
            }
            if (this.caught) this.carry(dt);
            // the sound: the nearest moving front
            let near = Infinity, pan = 0;
            const cam = cameraEntity.getPosition(), right = cameraEntity.right;
            for (const s of slide.streams) {
                if (s.stopped || s.delay > 0) continue;
                const d = Math.hypot(s.x - cam.x, s.z - cam.z);
                if (d < near) { near = d; pan = ((s.x - cam.x) * right.x + (s.z - cam.z) * right.z) / (d || 1); }
            }
            const loud = near < Infinity ? Math.min(1, 60 / (near + 20)) * Math.min(1, slide.age * 0.6) : 0;
            setAvalancheSound(loud, pan);
            // (gone, when you're far away or long after)
            const c = slide.crown[Math.floor(slide.crown.length / 2)];
            if (!this.caught && !this.running() && (slide.age > FORGET_AFTER || Math.hypot(player.x - c.x, player.z - c.z) > FORGET_FAR)) this.clear();
        }
        this.drawCloud(dt);
    }

    // ---------- STANDING ON THE DEBRIS ----------
    // The pile is up to a couple of metres deep: you (and anything put
    // on it) stand on top of it, not on the snow underneath. Its points
    // are sorted into 4 m cells, so finding the nearest few is quick.
    private debrisCells = new Map<number, number[]>();
    // the blocks lying on the debris, solid to stand on: where each is,
    // its footprint and how high it stands above the sheet, in 4 m cells
    private blockCells = new Map<number, Block[]>();
    private debrisBox = { minX: 0, maxX: -1, minZ: 0, maxZ: -1 };

    private indexDebris(columns: number) {
        const cells = new Map<number, number[]>();
        const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        const count = ROWS * columns;
        for (let k = 0; k < count; k++) {
            const x = this.sheet[k * 3], z = this.sheet[k * 3 + 2];
            const key = cellKey(Math.floor(x / 4), Math.floor(z / 4));
            const list = cells.get(key);
            if (list) list.push(k); else cells.set(key, [k]);
            box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
            box.minZ = Math.min(box.minZ, z); box.maxZ = Math.max(box.maxZ, z);
        }
        this.debrisCells = cells;
        this.debrisBox = box;
        // (only once it has stopped: while it runs, the flowing snow
        // follows the slope underneath, not its own debris)
        this.ground.extraHeight = this.running() ? null : (x, z) => this.debrisThickness(x, z);
    }

    // How deep the debris is here (0 off it): the nearby points' depths,
    // the closest counting most
    debrisThickness(x: number, z: number): number {
        const b = this.debrisBox;
        if (x < b.minX - 4 || x > b.maxX + 4 || z < b.minZ - 4 || z > b.maxZ + 4) return 0;
        const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
        let sum = 0, weights = 0, nearest = Infinity;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
            const list = this.debrisCells.get(cellKey(cx + i, cz + j));
            if (!list) continue;
            for (const k of list) {
                const d2 = (this.sheet[k * 3] - x) ** 2 + (this.sheet[k * 3 + 2] - z) ** 2;
                if (d2 > 36) continue;
                nearest = Math.min(nearest, d2);
                const w = 1 / (d2 + 0.5);
                sum += this.top[k] * w;
                weights += w;
            }
        }
        if (!weights) return 0;
        // (thinning out past the outermost points)
        const sheet = sum / weights * (1 - Math.min(1, Math.max(0, Math.sqrt(nearest) - 3) / 3));
        return sheet + this.blockHeight(x, z);
    }

    // The blocks are solid: how high the tallest one here stands above
    // the sheet (a rounded top, so you ski up and over rather than into)
    private blockHeight(x: number, z: number): number {
        if (!this.blockCells.size) return 0;
        const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
        let best = 0;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
            const list = this.blockCells.get(cellKey(cx + i, cz + j));
            if (!list) continue;
            for (const b of list) {
                const dx = x - b.x, dz = z - b.z;
                // (into the block's own turned frame)
                const u = (dx * b.c + dz * b.s) / b.rx, v = (-dx * b.s + dz * b.c) / b.rz;
                const r2 = u * u + v * v;
                if (r2 >= 1) continue;
                best = Math.max(best, b.top * Math.sqrt(1 - r2));
            }
        }
        return best;
    }

    private clear() {
        if (!this.slide) return;
        this.ground.extraHeight = null;
        this.debrisCells = new Map();
        this.blockCells = new Map();
        this.debrisBox = { minX: 0, maxX: -1, minZ: 0, maxZ: -1 };
        this.slide.entity.destroy();
        this.slide.blocks?.destroy();
        this.slide.mesh.destroy();
        this.slide = null;
        setAvalancheSound(0, 0);
    }

    // ---------- THE DEBRIS ----------
    // One sheet over the snow: a column for each stream (and a thin
    // edge either side), rows from the crown to the front. Thin near the
    // crown (the slab has gone, the old snow below shows), piled up
    // thick and lumpy where it stopped. And the crown: the fresh, blue-
    // white wall where the slab broke away.
    private buildDebris() {
        this.ground.extraHeight = null;         // (built on the bare snow, not on itself; set again below)
        const slide = this.slide!;
        const g = this.ground;
        const list = slide.streams;
        const positions: number[] = [], colors: number[] = [], indices: number[] = [];
        // a point along a stream's path, a share of the way to its front
        const along = (s: Stream, share: number): [number, number] => {
            const p = [...s.path, s.x, s.z], n = p.length / 2;      // (the path, and the front now)
            if (n < 2) return [p[0], p[1]];
            let total = 0;
            for (let k = 1; k < n; k++) total += Math.hypot(p[k * 2] - p[k * 2 - 2], p[k * 2 + 1] - p[k * 2 - 1]);
            let want = share * total;
            for (let k = 1; k < n; k++) {
                const l = Math.hypot(p[k * 2] - p[k * 2 - 2], p[k * 2 + 1] - p[k * 2 - 1]);
                if (want <= l || k === n - 1) {
                    const t = l > 0 ? Math.min(1, want / l) : 0;
                    return [p[k * 2 - 2] + (p[k * 2] - p[k * 2 - 2]) * t, p[k * 2 - 1] + (p[k * 2 + 1] - p[k * 2 - 1]) * t];
                }
                want -= l;
            }
            return [p[p.length - 2], p[p.length - 1]];
        };
        const running = this.running();
        const n = list.length;
        const inner = (n - 1) * SUB + 1;
        const columns = inner + 4;
        this.columns = columns;
        // (a few metres out from a side point a, away from its neighbour b)
        const out = (a: [number, number], b: [number, number], d: number): [number, number] => {
            const dx = a[0] - b[0], dz = a[1] - b[1], l = Math.hypot(dx, dz) || 1;
            return [a[0] + dx / l * d, a[1] + dz / l * d];
        };
        for (let j = 0; j < ROWS; j++) {
            const share = rowShare(j);
            const row: [number, number][] = list.map(s => along(s, share));
            // the streams, with SUB columns between each two
            const points: [number, number][] = [];
            for (let i = 0; i < n - 1; i++) {
                for (let k = 0; k < SUB; k++) {
                    const t = k / SUB;
                    points.push([row[i][0] + (row[i + 1][0] - row[i][0]) * t, row[i][1] + (row[i + 1][1] - row[i][1]) * t]);
                }
            }
            points.push(row[n - 1]);
            const last = points.length - 1;
            // and the thin edges either side, thinning out to the snow
            const full = [out(points[0], points[1], 5), out(points[0], points[1], 2.5), ...points, out(points[last], points[last - 1], 2.5), out(points[last], points[last - 1], 5)];
            for (let i = 0; i < columns; i++) {
                const [x, z] = full[i];
                // across: rounded, highest in the middle, thin at the sides
                const across = i === 0 || i === columns - 1 ? 0
                    : i === 1 || i === columns - 2 ? 0.12
                    : Math.pow(Math.sin(Math.PI * (0.08 + 0.84 * (i - 2) / (inner - 1))), 0.6);
                // along: a thin bed below the crown (the slab gone, the old
                // snow scoured), the deposit piled up near the front, and a
                // rounded toe
                const pile = Math.exp(-Math.pow((share - 0.82) / 0.15, 2));
                const t = Math.min(1, Math.max(0, (1 - share) / 0.05));
                const toe = t * t * (3 - 2 * t);
                // lumpy, in metre-sized and smaller lumps (fixed to the ground,
                // so they stay put while it's drawn again and again)
                const lumps = 0.5 + 0.9 * valueNoise(x / 3.4, z / 3.4) + 0.4 * (valueNoise(x / 1.2 + 37, z / 1.2) - 0.5);
                let thick = (0.07 + (running ? 0.5 : 1.45) * pile * slide.depth * lumps) * across * (0.15 + 0.85 * toe);
                // (never closer to the snow than this, or the snow's own
                // triangles poke through between its points)
                thick = Math.max(thick, 0.1);
                if (i === 0 || i === columns - 1 || j === ROWS - 1) thick = 0.03;
                positions.push(x, g.drawnHeight(x, z) + thick, z);
                this.top[j * columns + i] = thick;
                // fresh debris bright and a little blue; the bed a touch greyer
                const deposit = Math.min(1, pile * 2.2);
                const grain = valueNoise(x / 2.2 + 11, z / 2.2);
                const shade = 226 + deposit * 18 + grain * 8;
                colors.push(shade - 7, shade - 3, Math.min(255, shade + 5), 255);
            }
        }
        for (let j = 0; j < ROWS - 1; j++) {
            for (let i = 0; i < columns - 1; i++) {
                const a = j * columns + i, b = a + 1, c = a + columns, d = c + 1;
                indices.push(a, c, b, b, c, d);
            }
        }
        // the crown: a wall the slab's thickness high, with its lip above
        const base = positions.length / 3;
        const crown = slide.crown;
        for (let i = 0; i < crown.length; i++) {
            const s = list[i];
            const { x, z } = crown[i];
            const y = g.drawnHeight(x, z);
            // (uphill: back from the way the stream first ran)
            const ux = -(s.path.length >= 4 ? s.path[2] - s.path[0] : s.dx), uz = -(s.path.length >= 4 ? s.path[3] - s.path[1] : s.dz);
            const ul = Math.hypot(ux, uz) || 1;
            const lx = x + ux / ul * 2.5, lz = z + uz / ul * 2.5;
            const wall = slide.depth * (0.6 + 0.4 * Math.sin(Math.min(1, i / (crown.length - 1)) * Math.PI));
            positions.push(x, y + 0.15, z, x, y + wall, z, lx, g.drawnHeight(lx, lz) + 0.02, lz);
            colors.push(196, 212, 234, 255, 214, 226, 242, 255, 240, 244, 250, 255);
        }
        for (let i = 0; i < crown.length - 1; i++) {
            const a = base + i * 3, b = base + (i + 1) * 3;
            indices.push(a, b, a + 1, a + 1, b, b + 1);            // the wall
            indices.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);    // the lip
        }
        this.sheet = positions.slice(0, ROWS * this.columns * 3);
        this.indexDebris(this.columns);
        const normals = pc.calculateNormals(positions, indices);
        const mesh = slide.mesh;
        mesh.clear(true, false);
        mesh.setPositions(positions);
        mesh.setNormals(normals);
        mesh.setColors32(colors);
        mesh.setIndices(indices);
        mesh.update();
        slide.instance.mesh = mesh;         // (its shader, set up again for the new data)
    }

    // The pile: blocks and balls of hard snow, big and small, lying
    // about on the debris where it stopped
    private buildBlocks() {
        const standOn = this.ground.extraHeight;
        this.ground.extraHeight = null;         // (placed from the bare snow, like the sheet)
        try { this.placeBlocks(); } finally { this.ground.extraHeight = standOn; }
    }

    private placeBlocks() {
        this.blockCells = new Map();
        const slide = this.slide!;
        const columns = this.columns;
        const positions: number[] = [], colors: number[] = [], indices: number[] = [];
        const first = ROWS - Math.round(ROWS * 0.45);
        const count = slide.streams.length * BLOCKS;
        const at = (i: number, j: number, k: number) => this.sheet[(j * columns + i) * 3 + k];
        const deepest = Math.max(0.3, ...this.top);
        // chunks of the broken slab, rolled round and dumped where the
        // pile is deep: mostly small, now and then a big one
        for (let tries = 0, placed = 0; placed < count && tries < count * 6; tries++) {
            const i = 2 + Math.floor(Math.random() * (columns - 5));
            const j = first + Math.floor(Math.random() * (ROWS - 2 - first));
            const thick = this.top[j * columns + i];
            if (thick < 0.25 || Math.random() > thick / deepest) continue;
            placed++;
            const u = Math.random(), v = Math.random();
            const mix = (k: number) => (at(i, j, k) * (1 - u) + at(i + 1, j, k) * u) * (1 - v) + (at(i, j + 1, k) * (1 - u) + at(i + 1, j + 1, k) * u) * v;
            const size = (0.12 + Math.pow(Math.random(), 3) * 0.8) * (0.7 + 0.5 * Math.min(1, thick));
            const block = addLump(positions, colors, indices, mix(0), mix(1), mix(2), size, Math.random() * Math.PI);
            // (solid to stand on: see blockHeight)
            if (block.top > 0.08) {
                const key = cellKey(Math.floor(block.x / 4), Math.floor(block.z / 4));
                const list = this.blockCells.get(key);
                if (list) list.push(block); else this.blockCells.set(key, [block]);
            }
        }
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(positions);
        mesh.setNormals(pc.calculateNormals(positions, indices));
        mesh.setColors32(colors);
        mesh.setIndices(indices);
        mesh.update();
        const entity = new pc.Entity('Avalanche blocks');
        // (no shadows of their own: on these lumps, self-shadowing left
        // dark criss-cross lines; the sheet's shading gives them shade)
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, this.debrisMaterial)], castShadows: false, receiveShadows: true });
        app.root.addChild(entity);
        slide.blocks = entity;
    }

    // ---------- THE POWDER CLOUD ----------
    // Big soft puffs, as the spray's (effects/snowSpray.ts) but much
    // bigger and slower to settle, in one mesh

    private createCloud(): pc.Mesh {
        for (let i = 0; i < PUFFS; i++) this.puffs.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 0, size: 0, growth: 0, opacity: 0 });
        const uvs = new Float32Array(PUFFS * 8), normals = new Float32Array(PUFFS * 12), indices = new Uint32Array(PUFFS * 6);
        for (let i = 0; i < PUFFS; i++) {
            uvs.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
            for (let k = 0; k < 4; k++) normals[i * 12 + k * 3 + 1] = 1;
            const v = i * 4;
            indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
        }
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(this.puffPositions);
        mesh.setNormals(normals);
        mesh.setUvs(0, uvs);
        mesh.setColors32(this.puffColors);
        mesh.setIndices(indices);
        mesh.update();
        const material = new pc.StandardMaterial();
        material.useLighting = false;
        material.diffuse = new pc.Color(0, 0, 0);
        material.emissive = new pc.Color(1, 1, 1);
        material.emissiveVertexColor = true;
        const texture = puffTexture();
        material.emissiveMap = texture;
        material.opacityMap = texture;
        material.opacityMapChannel = 'a';
        material.opacityVertexColor = true;
        material.opacityVertexColorChannel = 'a';
        material.blendType = pc.BLEND_NORMAL;
        material.depthWrite = false;
        material.cull = pc.CULLFACE_NONE;
        material.update();
        const instance = new pc.MeshInstance(mesh, material);
        instance.cull = false;
        const entity = new pc.Entity('Avalanche cloud');
        entity.addComponent('render', { meshInstances: [instance], castShadows: false });
        app.root.addChild(entity);
        return mesh;
    }

    private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, strength: number) {
        const p = this.puffs[this.nextPuff];
        this.nextPuff = (this.nextPuff + 1) % PUFFS;
        Object.assign(p, {
            x, y, z, vx, vy, vz, age: 0, life: PUFF_LIFE * (0.6 + Math.random() * 0.6),
            size: 6 + Math.random() * 6, growth: 2 + Math.random() * 2.5, opacity: 0.4 + 0.4 * strength
        });
    }

    private drawCloud(dt: number) {
        const right = cameraEntity.right, up = cameraEntity.up;
        const drag = Math.exp(-0.7 * dt);
        const pos = this.puffPositions, col = this.puffColors;
        let any = false;
        for (let i = 0; i < PUFFS; i++) {
            const p = this.puffs[i];
            const v = i * 4;
            p.age += dt;
            if (p.age >= p.life) {
                if (col[v * 4 + 3] || pos[v * 3]) { pos.fill(0, v * 3, v * 3 + 12); col.fill(0, v * 4, v * 4 + 16); any = true; }
                continue;
            }
            any = true;
            p.vx *= drag; p.vz *= drag;
            p.vy = p.vy * drag + 0.2 * dt;             // (warm air: the cloud keeps rising a little)
            p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
            const t = p.age / p.life;
            const half = p.size * (1 + p.growth * Math.sqrt(t)) / 2;
            // (not sunk into the slope: the bottom of a big puff would show a hard edge)
            p.y = Math.max(p.y, this.ground.surfaceHeight(p.x, p.z) + half * 0.55);
            const alpha = p.opacity * Math.min(1, t * 6) * Math.pow(1 - t, 1.6) * 255;
            const rx = right.x * half, ry = right.y * half, rz = right.z * half;
            const ux = up.x * half, uy = up.y * half, uz = up.z * half;
            pos.set([
                p.x - rx - ux, p.y - ry - uy, p.z - rz - uz,
                p.x + rx - ux, p.y + ry - uy, p.z + rz - uz,
                p.x + rx + ux, p.y + ry + uy, p.z + rz + uz,
                p.x - rx + ux, p.y - ry + uy, p.z - rz + uz
            ], v * 3);
            col.set([214, 222, 234, alpha, 214, 222, 234, alpha, 248, 250, 255, alpha, 248, 250, 255, alpha], v * 4);
        }
        if (!any) return;
        this.puffMesh.setPositions(pos);
        this.puffMesh.setColors32(col);
        this.puffMesh.update(pc.PRIMITIVE_TRIANGLES, false);
    }
}

// The debris rows: how far along the path each is (closer together
// towards the front, where it piles up)
function cellKey(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
}

function rowShare(j: number): number {
    const t = j / (ROWS - 1);
    return 1 - Math.pow(1 - t, 1.8);
}

// A block lying on the debris, for standing on: its middle, its
// footprint's radii (turned by c, s) and its top above the sheet
interface Block { x: number; z: number; rx: number; rz: number; c: number; s: number; top: number }

// One chunk of hard snow: a block of the broken slab, its corners
// rounded off as it tumbled, lying tilted and half sunk in the pile (y:
// the pile's surface), lit a little brighter on top
function addLump(positions: number[], colors: number[], indices: number[], x: number, y: number, z: number, size: number, turn: number): Block {
    const base = positions.length / 3;
    const RINGS = 8, SIDES = 12;
    const sx = size * (0.8 + Math.random() * 0.5), sy = size * (0.5 + Math.random() * 0.3), sz = size * (0.7 + Math.random() * 0.5);
    const c = Math.cos(turn), s = Math.sin(turn);
    const tilt = (Math.random() - 0.5) * 0.6, tc = Math.cos(tilt), ts = Math.sin(tilt);
    const seed = [Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3];
    const middle = y + sy * 0.25;           // (the lower part in the pile)
    // (squarer than a ball: a superellipsoid)
    const square = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 0.6);
    for (let r = 0; r <= RINGS; r++) {
        const lat = (r / RINGS - 0.5) * Math.PI;
        const cl = Math.cos(lat), sl = Math.sin(lat);
        for (let k = 0; k < SIDES; k++) {
            const lon = k / SIDES * Math.PI * 2;
            const co = Math.cos(lon), so = Math.sin(lon);
            // its own broad dents and bulges
            const bump = 1 + 0.12 * Math.sin(2 * lon + seed[0]) * cl + 0.08 * Math.sin(3 * lat + seed[1]) + 0.05 * Math.sin(5 * lon + seed[2]) * cl;
            const px = square(cl) * square(co) * sx * bump, py = square(sl) * sy * bump, pz = square(cl) * square(so) * sz * bump;
            const ty = py * tc - pz * ts, tz = py * ts + pz * tc;
            positions.push(x + px * c - tz * s, middle + ty, z + px * s + tz * c);
            const shade = 226 + (sl + 1) * 11 + Math.random() * 4;
            colors.push(shade - 7, shade - 3, Math.min(255, shade + 4), 255);
        }
    }
    for (let r = 0; r < RINGS; r++) {
        for (let k = 0; k < SIDES; k++) {
            const a = base + r * SIDES + k, b = base + r * SIDES + (k + 1) % SIDES;
            // (wound so its faces look outwards)
            indices.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
        }
    }
    return { x, z, rx: sx * 0.85, rz: sz * 0.85, c, s, top: sy * 1.2 - 0.03 };
}

// Smooth noise 0..1 (for the debris' lumps)
function valueNoise(x: number, z: number): number {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const h = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
    const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
    const a = h(ix, iz), b = h(ix + 1, iz), c = h(ix, iz + 1), d = h(ix + 1, iz + 1);
    return (a + (b - a) * sx) * (1 - sz) + (c + (d - c) * sx) * sz;
}

// A billowing puff: lumpy round blobs, each lit from above and shaded
// underneath (the colour), soft at the edges (the alpha)
function puffTexture(): pc.Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    // the shape (alpha) first, white
    const blobs: [number, number, number][] = [[64, 70, 40]];
    for (let i = 0; i < 14; i++) {
        const a = i / 14 * Math.PI * 2 + (i % 3) * 0.4;
        const d = 18 + (i * 7 % 5) * 4;
        blobs.push([64 + Math.cos(a) * d, 66 + Math.sin(a) * d * 0.85, 16 + (i * 5 % 4) * 5]);
    }
    for (const [x, y, r] of blobs) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(255,255,255,0.55)');
        g.addColorStop(0.6, 'rgba(255,255,255,0.3)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, size, size);
    }
    // then the light on it, on a canvas of its own with no see-through
    // parts (faint see-through colours come out tinted on some screens)
    const shading = document.createElement('canvas');
    shading.width = shading.height = size;
    const sctx = shading.getContext('2d')!;
    sctx.fillStyle = 'rgb(236,240,246)';
    sctx.fillRect(0, 0, size, size);
    for (const [x, y, r] of blobs) {
        const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.45, r * 0.1, x, y, r * 1.1);
        g.addColorStop(0, 'rgba(255,255,255,0.4)');
        g.addColorStop(1, 'rgba(150,160,178,0.4)');
        sctx.fillStyle = g;
        sctx.beginPath();
        sctx.arc(x, y, r, 0, Math.PI * 2);
        sctx.fill();
    }
    // the alpha, from the shape (white, so its colour can't tint anything)
    const data = ctx.getImageData(0, 0, size, size);
    const light = sctx.getImageData(0, 0, size, size);
    for (let k = 0; k < data.data.length; k += 4) {
        data.data[k] = light.data[k]; data.data[k + 1] = light.data[k + 1]; data.data[k + 2] = light.data[k + 2];
    }
    const texture = new pc.Texture(app.graphicsDevice, {
        name: 'Avalanche puff', width: size, height: size, format: pc.PIXELFORMAT_RGBA8,
        mipmaps: true, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR
    });
    const pixels = texture.lock() as Uint8Array;
    pixels.set(data.data);
    texture.unlock();
    return texture;
}
