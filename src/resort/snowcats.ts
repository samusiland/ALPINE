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
import { GroomMap } from './groomMap.ts';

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
//
// Behind each one the piste is fresh corduroy again, lane by lane, while
// the rest is still skied off from the day (groomMap.ts). On the steepest
// pistes they work on a winch: a steel cable from a drum on the machine
// back to an anchor at the top of the piste holds them on the slope.
// Stay well clear: ski into the cable and you fall.
// --------------------------------------------------

const CATS = 14;
const SPEED_UP = 2.4;              // m/s climbing (about 9 km/h)
const SPEED_DOWN = 3.4;            // m/s going down
const LANE = 4.5;                  // metres between passes (a tiller is ~5 m wide)
const OUT_OF_SIGHT = 450;          // metres from the camera to come or go
const SPOT_LIGHTS = 3;             // real headlights at once (the nearest cats)
const SPOT_REACH = 380;
const HALF_WIDTH = 2.7, HALF_LENGTH = 3.9;   // the machine with blade and tiller (for bumping)
const WINCH_STEEP = 0.27;          // a piste this steep on average (height per metre) needs a winch
const WINCHES = 3;                 // at most this many winch cats
const CABLE_SEEN = 650;            // metres from the camera the cable is drawn
const CABLE_COLOR = new pc.Color(0.16, 0.16, 0.17);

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
    turned: boolean;      // it has just turned round onto a new lane
    winch: Winch | null;
}

interface Winch {
    x: number; y: number; z: number;   // the anchor at the top of the piste
    top: number;                       // ...how far along the line it is
    lamp: pc.MeshInstance;
    cable: pc.Vec3[];                  // where the cable runs, this frame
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

// The winch: a turning boom on the roof behind the cab, the drum on it
function buildWinch(b: MeshBuilder) {
    b.addCylinder(0, 1.75, -1.0, 0.5, 0.25, 14, DARK, STEEL);                 // turntable
    b.addRoundedBox([0, 2.35, -1.25], [0.5, 1.0, 0.6], 0.2, RED);            // the boom's foot
    b.addBeam([0, 2.8, -1.25], [0, 3.55, -2.4], 0.11, RED, 6);               // the boom
    b.addRoundedBox([0, 2.25, -1.7], [1.1, 0.7, 0.7], 0.3, STEEL);            // the drum's housing
    b.addCylinder(0, 3.45, -2.45, 0.16, 0.22, 10, DARK, DARK);               // the pulley at its end
}

// The anchor at the top of a winched piste: a steel post, an orange lamp
function buildAnchor(b: MeshBuilder, lamp: MeshBuilder) {
    b.addCylinder(0, 0, 0, 0.18, 1.5, 10, [70, 72, 76], [90, 92, 96]);
    b.addRoundedBox([0, 1.2, 0.2], [0.12, 0.12, 0.4], 0.2, [60, 60, 62]);
    b.addRoundedBox([0, 0.9, 0.19], [0.5, 0.36, 0.03], 0.1, [236, 186, 20]);  // a warning sign
    lamp.addCylinder(0, 1.5, 0, 0.09, 0.16, 10, [255, 140, 20]);
}

export class Snowcats {
    readonly lanes = new GroomMap();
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

        // the long pistes, spread through the list (so all over the mountain);
        // the steepest few get the winch cats (only groomed pistes: no
        // snowcat goes down a ski route)
        const long = lines.filter(l => l.length > 500 && l.shape.groomed).sort((a, b) => (a.minX + a.minZ) - (b.minX + b.minZ));
        const steepness = (l: Line) => (l.topHeight - l.bottomHeight) / l.length;
        const steep = long.filter(l => steepness(l) > WINCH_STEEP).sort((a, b) => steepness(b) - steepness(a)).slice(0, WINCHES);
        const winchBody = new MeshBuilder();
        buildWinch(winchBody);
        const winchMesh = winchBody.toMesh(device);
        const anchorBody = new MeshBuilder(), anchorLamp = new MeshBuilder();
        buildAnchor(anchorBody, anchorLamp);
        const anchorMesh = anchorBody.toMesh(device), anchorLampMesh = anchorLamp.toMesh(device);
        for (let i = 0; i < CATS && long.length; i++) {
            const line = i < steep.length ? steep[i] : long[Math.floor((i + 0.5) * long.length / CATS) % long.length];
            const entity = new pc.Entity('Snow groomer');
            entity.addComponent('render', {
                meshInstances: [
                    new pc.MeshInstance(bodyMesh, paint),
                    new pc.MeshInstance(glowMesh, this.glowMaterial),
                    new pc.MeshInstance(beaconMesh, this.beaconMaterial),
                    ...(i < steep.length ? [new pc.MeshInstance(winchMesh, paint)] : [])
                ],
                castShadows: true
            });
            entity.enabled = false;
            app.root.addChild(entity);
            let winch: Winch | null = null;
            if (i < steep.length) {
                // (the anchor: at the top of the piste, beside it)
                const top = line.downhill === 1 ? 0 : line.length;
                const p = pointOnLine(line.path, top);
                const ax = p.x - p.dirZ * (p.half + 3), az = p.z + p.dirX * (p.half + 3);
                const ay = ground.surfaceHeight(ax, az);
                const lamp = new pc.MeshInstance(anchorLampMesh, this.beaconMaterial);
                const anchor = new pc.Entity('Winch anchor');
                anchor.addComponent('render', { meshInstances: [new pc.MeshInstance(anchorMesh, paint), lamp], castShadows: true });
                anchor.setPosition(ax, ay - 0.05, az);
                anchor.setEulerAngles(0, Math.atan2(p.dirX * line.downhill, p.dirZ * line.downhill) * 180 / Math.PI, 0);
                app.root.addChild(anchor);
                winch = { x: ax, y: ay, z: az, top, lamp, cable: [] };
            }
            this.cats.push({ entity, line, at: line.length * ((i * 0.37) % 1), dir: i % 2 ? 1 : -1, lane: i % 5 - 2, x: 0, z: 0, y: 0, heading: 0, out: false, turned: false, winch });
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
        console.log(`ALPINE: ${this.cats.length} snow groomers (${steep.length} on winches: ${steep.map(l => `${l.shape.piste.ref || l.shape.piste.name || '?'} ${Math.round(steepness(l) * 100)}%`).join(', ')})`);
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
            if (cat.winch) cat.winch.lamp.visible = cat.out;
            if (!cat.out) { if (cat.entity.enabled) cat.entity.enabled = false; if (cat.winch) cat.winch.cable.length = 0; return; }
            this.drive(cat, dt);
            // (fresh corduroy behind the tiller)
            if (dt > 0) {
                const h = cat.heading * Math.PI / 180;
                this.lanes.record(i, cat.x - Math.sin(h) * 3.4, cat.z - Math.cos(h) * 3.4, cat.turned);
                cat.turned = false;
            }
            if (cat.winch) this.winch(cat, cat.winch, camera);
            const d = Math.hypot(cat.x - camera.x, cat.z - camera.z);
            cat.entity.enabled = true;
            if (d < SPOT_REACH) lit.push({ cat, d });
            this.bump(cat);
        });

        this.lanes.update(dt, camera);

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
        cat.at += cat.dir * (downhill ? SPEED_DOWN : SPEED_UP) * (cat.winch ? 0.7 : 1) * dt;
        if (cat.at <= 0 || cat.at >= line.length) {
            // the end of the piste: turn round onto the next lane
            cat.at = Math.max(0, Math.min(line.length, cat.at));
            cat.dir = cat.dir > 0 ? -1 : 1;
            cat.lane = cat.lane >= 2 ? -2 : cat.lane + 1;
            cat.turned = true;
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

    // The winch cable: from the pulley on the boom, down onto the snow and
    // back up the piste to the anchor (it lies on the snow, following the
    // piste's bends). Ski into it and you fall.
    private winch(cat: Cat, w: Winch, camera: pc.Vec3) {
        const h = cat.heading * Math.PI / 180, fx = Math.sin(h), fz = Math.cos(h);
        const cable = w.cable;
        cable.length = 0;
        // (the pulley, turned towards the anchor's side of the machine)
        const back = (w.top - cat.at) * cat.dir < 0 ? -1 : 1;
        const pulley = new pc.Vec3(cat.x - fx * 2.45 * back, cat.y + 3.45, cat.z - fz * 2.45 * back);
        cable.push(pulley);
        const g = this.ground;
        const step = 14, toward = Math.sign(w.top - cat.at);
        for (let d = cat.at + toward * 9; toward > 0 ? d < w.top : d > w.top; d += toward * step) {
            const p = pointOnLine(cat.line.path, d);
            cable.push(new pc.Vec3(p.x, g.surfaceHeight(p.x, p.z) + 0.08, p.z));
        }
        cable.push(new pc.Vec3(w.x, w.y + 1.2, w.z));
        if (Math.hypot(cat.x - camera.x, cat.z - camera.z) < CABLE_SEEN) {
            const lines: pc.Vec3[] = [];
            for (let k = 1; k < cable.length; k++) lines.push(cable[k - 1], cable[k]);
            app.drawLines(lines, CABLE_COLOR, true);
        }
        // (caught by it: near it and not well above it)
        if (player.riding || player.crashTimer > 0 || player.onFoot) return;
        for (let k = 1; k < cable.length; k++) {
            const a = cable[k - 1], b = cable[k];
            const ex = b.x - a.x, ez = b.z - a.z, len2 = ex * ex + ez * ez;
            if (len2 < 1e-6) continue;
            const t = Math.max(0, Math.min(1, ((player.x - a.x) * ex + (player.z - a.z) * ez) / len2));
            const cx = a.x + ex * t, cz = a.z + ez * t, cy = a.y + (b.y - a.y) * t;
            if (Math.hypot(player.x - cx, player.z - cz) < 0.5 && player.y < cy + 0.9 && player.y > cy - 1.5 && player.speed > 2) {
                showTrick('CAUGHT IN A WINCH CABLE!');
                player.crashTimer = CRASH_DURATION;
                player.fallCause = 'mogul';       // (tripped: over the tips)
                player.speed *= 0.2;
                player.airRotation = 0;
                player.flipRotation = 0;
                player.landedRotation = 0;
                return;
            }
        }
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
            player.fallCause = 'hit';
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

