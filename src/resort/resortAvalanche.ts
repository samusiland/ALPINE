import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { player, placePlayer, CRASH_DURATION } from '../player';
import { stowSkis } from '../skier';
import { showTrick, showHint, setFade } from '../hud';
import { offPisteAmount, pisteAt } from '../world/ground';
import { career, earn, formatChf, spend } from '../career';
import { avalancheDanger, hasKit, RESCUE_PRICE } from '../avalanche';
import { crunch, playWhumpf, setAvalancheSound } from '../audio';
import { snapCamera } from '../camera';
import { createDebrisMaterial } from './terrainMaterial.ts';
import { AvalancheDebris, noise, type Block, type CrownPoint } from './avalancheDebris.ts';
import type { RockTextures } from './rockTexture.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// AVALANCHES (the danger level and the kit: avalanche.ts)
// Skiing steep powder (over 30°) away from the pistes can break the
// snowpack: a "whumpf", a crack across the slope above you, and the
// slab slides. It's a river of snow: a row of streams side by side,
// each running down the fall line, faster on steep ground, slower on
// gentle ground, until it stops in a pile of lumpy debris (see
// avalancheDebris.ts). A powder cloud boils up from its front.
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
const START_ZONE = 45;              // metres: the slab goes from here altogether, nothing stays
const FLANK = 42;                   // metres: how far the crown's wall runs down each side
const CARRIED = 6;                  // seconds swept along at most, before it buries you
const RESCUE_KIT = 6;               // seconds buried, with a transceiver
const RESCUE_SEARCH = 10;           // ...without
const CLOSE_CALL = 35;              // metres: it passed you this close, you got away
const FORGET_FAR = 3000;            // metres away: its debris is cleared away
const BIG_BLOCK = 0.34;              // metres: a chunk this high stops you, a smaller one bursts
const KNOCK_DOWN = 5;               // m/s: run into one faster than this and you fall
const FORGET_AFTER = 900;           // seconds...
const FORGET_NEAR = 600;            // ...unless you're still this close to it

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
    far: number;                    // metres from the crown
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
    spacing: number;                // metres from one stream to the next, at the crown
    debris: AvalancheDebris;
    broken: number;                 // the crown: how much of its sides is drawn (0..2)
    done: boolean;                  // all has settled, the chunks lie on it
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
    private readonly debrisMaterial: pc.StandardMaterial;
    private readonly puffs: Puff[] = [];
    private nextPuff = 0;
    private puffMesh: pc.Mesh;
    private readonly puffPositions = new Float32Array(PUFFS * 12);
    private readonly puffColors = new Uint8Array(PUFFS * 16);

    constructor(ground: ResortGround, rescueSpot: () => { x: number; z: number; heading: number }, macro: MacroMaps, rock: RockTextures) {
        this.ground = ground;
        this.rescueSpot = rescueSpot;
        this.debrisMaterial = createDebrisMaterial(macro, rock);
        this.warmUp();
        this.puffMesh = this.createCloud();
    }

    // (its shader is made while the game loads, not when the first slab
    // breaks: one triangle too small to see, always drawn)
    private warmUp() {
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions([0, 0, 0, 0, 0, 0, 0, 0, 0]);
        mesh.setNormals([0, 1, 0, 0, 1, 0, 0, 1, 0]);
        mesh.setVertexStream(pc.SEMANTIC_TANGENT, [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1], 4);
        mesh.setUvs(0, [0, 0, 0, 0, 0, 0]);
        mesh.setUvs(1, [0, 0, 0, 0, 0, 0]);
        mesh.setColors32([255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 0]);
        mesh.setIndices([0, 1, 2]);
        mesh.update();
        const instance = new pc.MeshInstance(mesh, this.debrisMaterial);
        instance.cull = false;
        const entity = new pc.Entity('Avalanche debris shader');
        entity.addComponent('render', { meshInstances: [instance], castShadows: false, receiveShadows: true });
        app.root.addChild(entity);
    }

    // ---------- SETTING ONE OFF ----------

    // How steep the slope is here, in degrees, and which way is up
    // (the mountain's own: the slide runs over it, not over its own debris)
    private slope(x: number, z: number) {
        const g = this.ground, e = 4;
        const gx = (g.snowHeight(x + e, z) - g.snowHeight(x - e, z)) / (2 * e);
        const gz = (g.snowHeight(x, z + e) - g.snowHeight(x, z - e)) / (2 * e);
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

    // Is a slide still running (or its snow still settling)? Where did each of its streams stop (its
    // path, crown to front)? null: no slide
    slideState(): { running: boolean; paths: number[][] } | null {
        if (!this.slide) return null;
        return { running: !this.slide.done, paths: this.slide.streams.map(s => s.path.concat([s.x, s.z])) };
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
                delay: Math.abs(across) / 45, path: [sx, sz], walked: 0, far: 0, stopped: false, emit: 0
            });
        }
        this.slide = {
            streams, crown, depth: 0.6 + danger * 0.12 + Math.random() * 0.3, age: 0, closest: Infinity, caughtYou: false,
            spacing: width / (count - 1), debris: new AvalancheDebris(this.ground, this.debrisMaterial), broken: 0, done: false
        };
        this.breakCrown();
        // (from now on you stand on what it leaves, as it piles up)
        const debris = this.slide.debris;
        this.ground.extraHeight = (px, pz) => {
            if (player.onFoot || Math.abs(px - player.x) > 4 || Math.abs(pz - player.z) > 4) return debris.thickness(px, pz);
            const h = player.heading * Math.PI / 180;
            return debris.underSkis(px, pz, Math.sin(h), Math.cos(h));
        };
        this.lastLip = debris.lip(player.x, player.z);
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
            if ((s.v < 0.5 && slide.age > 3) || slide.age > 60) { this.stop(s); continue; }
            const step = s.v * dt;
            s.x += s.dx * step;
            s.z += s.dz * step;
            s.walked += step;
            if (s.walked >= SAMPLE) { s.walked = 0; s.path.push(s.x, s.z); this.leave(s); }
            // the powder cloud boils up from the fast front
            if (s.v > 6) {
                s.emit += dt * s.v * 0.6;
                while (s.emit >= 1) {
                    s.emit--;
                    this.puff(s.x + (Math.random() - 0.5) * 6, g.snowHeight(s.x, s.z) + 3, s.z + (Math.random() - 0.5) * 6,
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
            player.fallCause = 'avalanche';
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
        player.fallCause = '';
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
                if (!this.running() && !slide.caughtYou && slide.closest < CLOSE_CALL) earn(0, 40, 'YOU OUTRAN THE AVALANCHE');
            }
            if (!slide.done) {
                slide.debris.update(dt);
                slide.debris.addChunks(player);
                // (the wall runs down the sides as the snow beside it goes)
                if (slide.broken < 2 && slide.age > (slide.broken ? 6 : 3)) {
                    slide.broken++;
                    this.breakCrown();
                    this.lastLip = slide.debris.lip(player.x, player.z);
                }
                if (!this.running() && slide.broken === 2 && slide.debris.settled) slide.done = true;
            }
            if (!this.caught) this.meet(slide.debris);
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
            const away = Math.hypot(player.x - c.x, player.z - c.z);
            if (!this.caught && !this.running() && (away > FORGET_FAR || slide.age > FORGET_AFTER && away > FORGET_NEAR)) this.clear();
            else slide.debris.lift(cam);
        }
        this.drawCloud(dt);
    }

    // ---------- SKIING INTO WHAT IT LEFT ----------
    // Debris is no powder: it sets hard as concrete in minutes. Over the
    // pile you're shaken about and slowed down (player.rubble, see
    // player.ts); small chunks burst on your skis; a big one stops you,
    // and so does the wall of the crown: fast, you go over your tips
    private lastX = 0;
    private lastZ = 0;
    private lastY = 0;
    private lastLip = 0;

    private meet(debris: AvalancheDebris) {
        const x0 = this.lastX, z0 = this.lastZ, y0 = this.lastY, lip0 = this.lastLip;
        this.lastX = player.x; this.lastZ = player.z; this.lastY = player.y;
        this.lastLip = debris.lip(player.x, player.z);
        const skiing = !player.riding && !player.onFoot && !player.climbing && !player.indoors && !player.gliding && !player.wingsuit;
        const pile = skiing && !player.airborne ? debris.pileAt(player.x, player.z) : 0;
        player.rubble = smoothstep(0.05, 0.45, pile);
        if (!skiing || Math.hypot(player.x - x0, player.z - z0) > 4) return;      // (moved: the map, a restart)

        // the wall, from below: its top is well above where your boots
        // were a moment ago (the ground has lifted you onto it by now)
        if (this.lastLip - lip0 > 0.35 && this.ground.surfaceHeight(player.x, player.z) - y0 > 0.3) {
            player.x = x0; player.z = z0;
            player.airborne = false;
            player.verticalVelocity = 0;
            this.lastX = x0; this.lastZ = z0; this.lastLip = lip0;
            this.knock('INTO THE WALL OF THE AVALANCHE!', 0);
            player.y = this.lastY = this.ground.surfaceHeight(player.x, player.z);
            return;
        }
        const h = player.heading * Math.PI / 180, fx = Math.sin(h), fz = Math.cos(h);
        // (the front of the skis gets there first)
        const near = debris.touching(player.x + fx * 0.45, player.z + fz * 0.45, 0.55);
        if (!near.length) return;
        const small: Block[] = [];
        for (const b of near) {
            // (jumped over)
            const foot = this.ground.snowHeight(b.x, b.z) + debris.pileAt(b.x, b.z);
            if (player.y > foot + b.top) continue;
            if (b.top < BIG_BLOCK) { if (player.speed > 1.5) small.push(b); continue; }
            // round it, or against it
            let nx = player.x - b.x, nz = player.z - b.z;
            const d = Math.hypot(nx, nz) || 1, clear = Math.max(b.rx, b.rz) + 0.5;
            nx /= d; nz /= d;
            const into = -(fx * nx + fz * nz);
            if (into <= 0.15 && d >= clear) continue;
            if (d < clear) { player.x = b.x + nx * clear; player.z = b.z + nz * clear; }
            if (into > 0.45) this.knock('HIT A BLOCK OF SNOW!', 1 - into);
            // (a glancing knock: turned aside, along it)
            else if (into > 0) {
                player.speed *= 1 - 0.5 * into;
                const side = Math.sign(fx * nz - fz * nx) || 1;
                player.heading -= side * into * 40;
            }
            if (!player.airborne) player.y = this.ground.surfaceHeight(player.x, player.z);
            this.lastX = player.x; this.lastZ = player.z;
        }
        if (!small.length) return;
        debris.smash(small);
        let weight = 0;
        for (const b of small) {
            weight += b.top;
            player.smashed.push({ x: b.x, y: this.ground.surfaceHeight(b.x, b.z), z: b.z, size: b.top });
        }
        player.speed *= Math.max(0.6, 1 - weight * 0.35);
        player.landingCompression = Math.max(player.landingCompression, Math.min(0.14, weight * 0.3));
        crunch(Math.min(1, weight * 1.6));
    }

    // Stopped dead by something hard (`keep`: the share of your speed left)
    private knock(message: string, keep: number) {
        if (player.speed > KNOCK_DOWN && player.crashTimer <= 0) {
            showTrick(message);
            player.crashTimer = CRASH_DURATION;
            player.fallCause = 'mogul';             // (over the tips)
            player.airRotation = 0;
            player.flipRotation = 0;
            player.landedRotation = 0;
            player.speed *= Math.max(0.25, keep);
        } else player.speed *= Math.max(0, Math.min(0.7, keep));
    }

    private clear() {
        if (!this.slide) return;
        player.rubble = 0;
        this.ground.extraHeight = null;
        this.slide.debris.destroy();
        this.slide = null;
        setAvalancheSound(0, 0);
    }

    // ---------- WHAT IT LEAVES (avalancheDebris.ts) ----------

    // The snow a stream leaves behind, at its front: all of it slides over
    // the bed; where it slows down, more and more of it stays
    private leave(s: Stream) {
        const slide = this.slide!;
        slide.debris.scour(s.x, s.z, slide.spacing * 0.75 + 2.5);
        s.far += SAMPLE;
        if (s.far < START_ZONE) return;
        const stays = 1 - smoothstep(6, 18, s.v);
        if (stays > 0.02) slide.debris.pile(s.x, s.z, slide.depth * 0.17 * stays, slide.spacing * 0.9);
    }

    // A stream stops: what was still running behind its front piles up on it
    private stop(s: Stream) {
        s.stopped = true;
        if (s.far < START_ZONE) return;
        const slide = this.slide!, n = s.path.length / 2;
        for (let k = Math.max(0, n - 9); k < n; k++) {
            const near = (k - (n - 9)) / 9;
            slide.debris.pile(s.path[k * 2], s.path[k * 2 + 1], slide.depth * 0.2 * Math.sin(near * Math.PI * 0.8 + 0.3), slide.spacing);
        }
    }

    // The fracture line: across the top, and some way down each side,
    // getting lower. It breaks in steps and notches, never straight
    private breakCrown() {
        const slide = this.slide!, list = slide.streams, crown = slide.crown, last = crown.length - 1;
        const rough: { x: number; z: number; share: number }[] = [];
        // (down one side: along the outer stream's own path, a little outside it)
        const side = (s: Stream, other: Stream) => {
            const points: { x: number; z: number; share: number }[] = [];
            const n = Math.min(s.path.length / 2, Math.floor(FLANK / SAMPLE));
            for (let k = 1; k < n; k++) {
                const x = s.path[k * 2], z = s.path[k * 2 + 1];
                let tx = x - s.path[k * 2 - 2], tz = z - s.path[k * 2 - 1];
                const l = Math.hypot(tx, tz) || 1;
                tx /= l; tz /= l;
                // (away from the other side)
                const away = (other.path[0] - s.path[0]) * -tz + (other.path[1] - s.path[1]) * tx > 0 ? -1 : 1;
                points.push({ x: x - tz * away * 3.5, z: z + tx * away * 3.5, share: Math.pow(1 - k / n, 0.7) });
            }
            return points;
        };
        rough.push(...side(list[0], list[last]).reverse());
        for (const p of crown) rough.push({ ...p, share: 1 });
        rough.push(...side(list[last], list[0]));
        // (which way is out: away from the middle of the slab)
        const middle = list[Math.floor(last / 2)], m = Math.min(middle.path.length / 2 - 1, 5);
        const inX = middle.path[m * 2], inZ = middle.path[m * 2 + 1];
        const line: CrownPoint[] = [];
        for (let k = 0; k < rough.length - 1; k++) {
            const p = rough[k], q = rough[k + 1], l = Math.hypot(q.x - p.x, q.z - p.z);
            const steps = Math.max(1, Math.round(l / 1.1));
            for (let i = 0; i < steps; i++) {
                const t = i / steps;
                line.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, ox: 0, oz: 0, wall: (p.share + (q.share - p.share) * t) * slide.depth });
            }
        }
        const outward = line.map((p, k) => {
            const a = line[Math.max(0, k - 5)], b = line[Math.min(line.length - 1, k + 5)];
            let ox = -(b.z - a.z), oz = b.x - a.x;
            const l = Math.hypot(ox, oz) || 1;
            const out = ox * (p.x - inX) + oz * (p.z - inZ) >= 0 ? 1 : -1;
            ox *= out / l; oz *= out / l;
            return [ox, oz];
        });
        line.forEach((p, k) => {
            const [ox, oz] = outward[k];
            const step = (noise(p.x / 7, p.z / 7) - 0.5) * 5 + (noise(p.x / 1.9 + 5, p.z / 1.9) - 0.5) * 1.1;
            p.x += ox * step; p.z += oz * step;
            p.ox = ox; p.oz = oz;
            p.wall *= 0.8 + 0.4 * noise(p.x / 9 + 3, p.z / 9);
        });
        slide.debris.setCrown(line);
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
            p.y = Math.max(p.y, this.ground.snowHeight(p.x, p.z) + half * 0.55);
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

function smoothstep(from: number, to: number, v: number): number {
    const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
    return t * t * (3 - 2 * t);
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
