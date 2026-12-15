import * as pc from 'playcanvas';
import { app } from '../engine';
import { player, CRASH_DURATION } from '../player';
import { showTrick } from '../hud';
import { clockMinutes } from '../dayClock';
import { MeshBuilder } from '../meshBuilder';
import type { RGB } from '../meshBuilder';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import { pointOnLine, type Line } from './resortSkiers.ts';

// --------------------------------------------------
// SNOW GROOMERS AT NIGHT
// When the lifts close the snowcats come out: big tracked machines
// that push the snow level with the blade in front and comb it into
// corduroy with the tiller behind. All evening (and again before dawn)
// they crawl up and down the pistes, lane by lane, headlights and
// orange beacons glowing across the mountain. By morning the pistes
// are fresh: your old tracks are gone (resortGame.ts).
//
// Out of hours they're in the garage (they come and go only out of sight).
// Ski into one and you fall.
// --------------------------------------------------

const CATS = 14;
const SPEED_UP = 2.4;              // m/s climbing (about 9 km/h)
const SPEED_DOWN = 3.4;            // m/s going down
const LANE = 4.5;                  // metres between passes (a tiller is ~5 m wide)
const OUT_OF_SIGHT = 450;          // metres from the camera to come or go
const SPOT_LIGHTS = 3;             // real headlights at once (the nearest cats)
const SPOT_REACH = 380;
const HALF_WIDTH = 2.7, HALF_LENGTH = 3.9;   // the machine with blade and tiller (for bumping)

// On duty: from just after the lifts close to near midnight, and again before dawn
function onDuty(at: number, i: number): boolean {
    const start = 16 * 60 + 45 + (i % 4) * 10, end = 23 * 60 + 30 - (i % 3) * 25;
    const early = at >= 4 * 60 + 30 + (i % 5) * 10 && at < 7 * 60 + 40 && i % 2 === 0;
    return (at >= start && at < end) || early;
}

interface Cat {
    entity: pc.Entity;
    line: Line;
    at: number;
    dir: 1 | -1;          // along the line
    lane: number;
    x: number; z: number; y: number;
    heading: number;
    out: boolean;
}

const RED: RGB = [178, 28, 24];
const DARK: RGB = [28, 29, 31];
const STEEL: RGB = [96, 98, 102];
const GLASS: RGB = [22, 30, 38];

function buildMachine(b: MeshBuilder, glow: MeshBuilder, beacon: MeshBuilder) {
    // the tracks: wide rubber belts with steel cleats
    for (const side of [-1, 1]) {
        b.addRoundedBox([side * 1.72, 0.48, 0], [0.9, 0.9, 4.5], 0.45, DARK);
        for (let k = -8; k <= 8; k++) b.addRoundedBox([side * 1.72, 0.95, k * 0.26], [0.92, 0.05, 0.07], 0.2, STEEL);
        b.addRoundedBox([side * 1.72, 0.48, 0], [0.95, 0.42, 3.6], 0.3, STEEL);      // (the wheels behind the belt)
    }
    // chassis and engine cover
    b.addRoundedBox([0, 1.12, -0.2], [2.7, 0.7, 4.3], 0.25, RED);
    b.addRoundedBox([0, 1.55, -1.3], [2.3, 0.35, 1.9], 0.3, RED);
    // the cab: red, glass all round, a white roof
    b.addRoundedBox([0, 2.2, 0.55], [2.05, 1.45, 1.75], 0.18, RED);
    b.addRoundedBox([0, 2.98, 0.55], [2.15, 0.12, 1.85], 0.3, [232, 232, 230]);
    b.addRoundedBox([0, 2.3, 1.43], [1.85, 0.95, 0.04], 0.1, GLASS);              // windscreen
    for (const side of [-1, 1]) b.addRoundedBox([side * 1.03, 2.3, 0.55], [0.04, 0.85, 1.5], 0.1, GLASS);
    b.addRoundedBox([0, 2.3, -0.33], [1.8, 0.8, 0.04], 0.1, GLASS);
    // the blade in front, on two arms
    b.addRoundedBox([0, 0.72, 3.05], [5.0, 1.05, 0.22], 0.15, STEEL);
    b.addRoundedBox([0, 0.24, 3.12], [5.0, 0.1, 0.3], 0.3, DARK);
    for (const side of [-1, 1]) b.addBeam([side * 0.9, 1.0, 1.8], [side * 1.3, 0.8, 2.95], 0.1, DARK, 6);
    // the tiller behind (the comb that leaves the corduroy) and its rubber finisher
    b.addRoundedBox([0, 0.5, -3.0], [5.1, 0.6, 0.95], 0.25, [60, 62, 66]);
    b.addRoundedBox([0, 0.12, -3.85], [5.1, 0.04, 0.9], 0.3, DARK);
    b.addBeam([0, 1.0, -2.3], [0, 0.75, -2.75], 0.12, DARK, 6);
    // lights: a bar on the roof, headlights, red at the back
    glow.addRoundedBox([0, 3.1, 1.25], [1.7, 0.12, 0.12], 0.3, [255, 250, 235]);
    for (const side of [-1, 1]) {
        glow.addRoundedBox([side * 0.95, 1.38, 2.16], [0.34, 0.14, 0.04], 0.3, [255, 248, 230]);
        glow.addRoundedBox([side * 1.2, 1.4, -2.38], [0.2, 0.12, 0.04], 0.3, [255, 30, 20]);
    }
    beacon.addCylinder(0, 3.04, -0.2, 0.11, 0.18, 10, [255, 140, 20]);
}

export class Snowcats {
    private readonly cats: Cat[] = [];
    private readonly ground: ResortGround;
    private readonly spots: pc.Entity[] = [];
    private readonly beaconMaterial: pc.StandardMaterial;
    private readonly glowMaterial: pc.StandardMaterial;
    private time = 0;

    constructor(ground: ResortGround, macro: MacroMaps, lines: Line[]) {
        this.ground = ground;
        const body = new MeshBuilder(), glow = new MeshBuilder(), beacon = new MeshBuilder();
        buildMachine(body, glow, beacon);
        const device = app.graphicsDevice;
        const bodyMesh = body.toMesh(device), glowMesh = glow.toMesh(device), beaconMesh = beacon.toMesh(device);

        const paint = new pc.StandardMaterial();
        paint.diffuseVertexColor = true;
        paint.useMetalness = true;
        paint.metalness = 0.2;
        paint.gloss = 0.5;
        applyMountainLight(paint, macro);
        paint.update();
        this.glowMaterial = lightMaterial(3);
        this.beaconMaterial = lightMaterial(4);

        // the long pistes, spread through the list (so all over the mountain)
        const long = lines.filter(l => l.length > 500).sort((a, b) => (a.minX + a.minZ) - (b.minX + b.minZ));
        for (let i = 0; i < CATS && long.length; i++) {
            const line = long[Math.floor((i + 0.5) * long.length / CATS) % long.length];
            const entity = new pc.Entity('Snow groomer');
            entity.addComponent('render', {
                meshInstances: [
                    new pc.MeshInstance(bodyMesh, paint),
                    new pc.MeshInstance(glowMesh, this.glowMaterial),
                    new pc.MeshInstance(beaconMesh, this.beaconMaterial)
                ],
                castShadows: true
            });
            entity.enabled = false;
            app.root.addChild(entity);
            this.cats.push({ entity, line, at: line.length * ((i * 0.37) % 1), dir: i % 2 ? 1 : -1, lane: i % 5 - 2, x: 0, z: 0, y: 0, heading: 0, out: false });
        }

        // the headlights' beams for the nearest few
        for (let i = 0; i < SPOT_LIGHTS; i++) {
            const e = new pc.Entity('Snow groomer headlights');
            e.addComponent('light', {
                type: 'spot', color: new pc.Color(0.95, 0.96, 1), intensity: 2.2, range: 55,
                innerConeAngle: 20, outerConeAngle: 42, falloffMode: pc.LIGHTFALLOFF_LINEAR, castShadows: false
            });
            e.enabled = false;
            app.root.addChild(e);
            this.spots.push(e);
        }
        console.log(`ALPINE: ${this.cats.length} snow groomers`);
    }

    // The nearest snow groomer at work (for its engine's sound)
    nearest(x: number, z: number): { x: number; y: number; z: number } | null {
        let best: Cat | null = null, bestD = Infinity;
        for (const c of this.cats) {
            if (!c.out) continue;
            const d = Math.hypot(c.x - x, c.z - z);
            if (d < bestD) { bestD = d; best = c; }
        }
        return best ? { x: best.x, y: best.y, z: best.z } : null;
    }

    update(dt: number, camera: pc.Vec3) {
        this.time += dt;
        const at = clockMinutes();
        // the beacons turn (a flash every ~0.8 s)
        this.beaconMaterial.emissiveIntensity = 1 + 5 * Math.max(0, Math.sin(this.time * 7.8)) ** 4;
        this.beaconMaterial.update();

        const lit: { cat: Cat; d: number }[] = [];
        this.cats.forEach((cat, i) => {
            // (they only come out or go in where nobody sees it)
            const duty = onDuty(at, i);
            if (duty !== cat.out) {
                if (duty) this.drive(cat, 0);           // (where it would be)
                if (Math.hypot(cat.x - camera.x, cat.z - camera.z) > OUT_OF_SIGHT) cat.out = duty;
            }
            if (!cat.out) { if (cat.entity.enabled) cat.entity.enabled = false; return; }
            this.drive(cat, dt);
            const d = Math.hypot(cat.x - camera.x, cat.z - camera.z);
            cat.entity.enabled = true;
            if (d < SPOT_REACH) lit.push({ cat, d });
            this.bump(cat);
        });

        lit.sort((a, b) => a.d - b.d);
        this.spots.forEach((spot, i) => {
            const c = lit[i]?.cat;
            spot.enabled = !!c;
            if (!c) return;
            const h = c.heading * Math.PI / 180;
            spot.setPosition(c.x + Math.sin(h) * 2.4, c.y + 2.9, c.z + Math.cos(h) * 2.4);
            // (a spot shines down its -Y: turned to shine ahead and a little down)
            spot.setEulerAngles(0, c.heading, 0);
            spot.rotateLocal(-72, 0, 0);
        });
    }

    // Along the piste, lane by lane: up one way, down the next
    private drive(cat: Cat, dt: number) {
        const line = cat.line;
        const downhill = cat.dir === line.downhill;
        cat.at += cat.dir * (downhill ? SPEED_DOWN : SPEED_UP) * dt;
        if (cat.at <= 0 || cat.at >= line.length) {
            // the end of the piste: turn round onto the next lane
            cat.at = Math.max(0, Math.min(line.length, cat.at));
            cat.dir = cat.dir > 0 ? -1 : 1;
            cat.lane = cat.lane >= 2 ? -2 : cat.lane + 1;
        }
        const p = pointOnLine(line.path, cat.at);
        const lanes = Math.max(0, p.half - HALF_WIDTH) / 2;
        const offset = Math.max(-lanes, Math.min(lanes, cat.lane * LANE * 0.5));
        const x = p.x - p.dirZ * offset, z = p.z + p.dirX * offset;
        const wanted = Math.atan2(p.dirX * cat.dir, p.dirZ * cat.dir) * 180 / Math.PI;
        // (turning round at the end takes a moment)
        const turn = ((wanted - cat.heading + 540) % 360) - 180;
        cat.heading += dt > 0 ? Math.sign(turn) * Math.min(Math.abs(turn), 40 * dt) : turn;
        cat.x = x; cat.z = z;
        cat.y = this.ground.surfaceHeight(x, z);
        // sitting on the slope: tipped along and across it
        const h = cat.heading * Math.PI / 180, fx = Math.sin(h), fz = Math.cos(h);
        const g = this.ground;
        const along = (g.surfaceHeight(x + fx * 2, z + fz * 2) - g.surfaceHeight(x - fx * 2, z - fz * 2)) / 4;
        const across = (g.surfaceHeight(x + fz * 1.6, z - fx * 1.6) - g.surfaceHeight(x - fz * 1.6, z + fx * 1.6)) / 3.2;
        cat.entity.setPosition(x, cat.y, z);
        cat.entity.setEulerAngles(0, cat.heading, 0);
        cat.entity.rotateLocal(-Math.atan(along) * 180 / Math.PI, 0, -Math.atan(across) * 180 / Math.PI);
    }

    // Skiing into one: pushed off it, and (fast) a fall
    private bump(cat: Cat) {
        if (player.riding || player.airborne && player.y - cat.y > 3.5) return;
        const dx = player.x - cat.x, dz = player.z - cat.z;
        if (Math.abs(dx) > 6 || Math.abs(dz) > 6) return;
        const h = cat.heading * Math.PI / 180, fx = Math.sin(h), fz = Math.cos(h);
        const ahead = dx * fx + dz * fz, side = dx * fz - dz * fx;
        if (Math.abs(ahead) > HALF_LENGTH || Math.abs(side) > HALF_WIDTH) return;
        // out by the nearest side
        const outAhead = HALF_LENGTH - Math.abs(ahead), outSide = HALF_WIDTH - Math.abs(side);
        if (outAhead < outSide) {
            const push = Math.sign(ahead || 1) * (outAhead + 0.1);
            player.x += fx * push; player.z += fz * push;
        } else {
            const push = Math.sign(side || 1) * (outSide + 0.1);
            player.x += fz * push; player.z -= fx * push;
        }
        if (player.speed > 3 && player.crashTimer <= 0 && !player.onFoot) {
            showTrick('HIT A SNOW GROOMER!');
            player.crashTimer = CRASH_DURATION;
            player.speed *= 0.3;
            player.airRotation = 0;
            player.flipRotation = 0;
            player.landedRotation = 0;
        }
    }
}

// Lamps: glowing, unlit by anything else
function lightMaterial(strength: number): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuse = new pc.Color(0.05, 0.05, 0.05);
    m.emissive = new pc.Color(1, 1, 1);
    m.emissiveVertexColor = true;
    m.emissiveIntensity = strength;
    m.update();
    return m;
}

