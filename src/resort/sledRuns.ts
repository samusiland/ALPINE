import { isOpen, lockedText } from '../unlocks';
import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { canvasTexture } from '../liftTextures';
import { player } from '../player';
import { skier, SLED_SEAT } from '../skier';
import { showHint, showTrick } from '../hud';
import type { PlayerInput } from '../input';
import { toLocal } from './geo.ts';
import type { Piste, Point } from './types.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// SLED RUNS
// The resort's real sled runs, where OpenStreetMap has them
// (piste:type=sled): Zermatt's Schlittelbahn Rotenboden, SchweizMobil
// route 175, from the Rotenboden stop of the Gornergrat railway down
// to Riffelberg (about 1.5 km, 240 m down). Each is a narrow packed
// track on the piste map (purple, as Swiss winter maps draw sled runs).
//
// At the top, beside the track, a rack of wooden Davos sleds and the
// run's sign: press E there to take one. On the sled you sit up, legs
// out in front (player.ts: sledStep): A/D lean and drag a heel to
// steer, S digs both heels in, W pushes along with your hands. Stopped,
// E gets you off (at the bottom, the sled goes back in the rack there).
// --------------------------------------------------

interface SledRunMap {
    slug: string;
    name: string;
    osm: number;                     // the OpenStreetMap route relation
    line: [number, number][];        // lon, lat, from the top down
    from: string;
    to: string;
}

// (© OpenStreetMap contributors: relation 19802188, its ways joined end to end)
const RUNS: SledRunMap[] = [
    {
        slug: 'zermatt', name: 'Schlittelbahn Rotenboden', osm: 19802188, from: 'Rotenboden', to: 'Riffelberg',
        line: [[7.7651373, 45.9845207], [7.7646705, 45.9848021], [7.7643353, 45.9849754], [7.7640737, 45.985077], [7.7614975, 45.9859147],
            [7.7602878, 45.986239], [7.7599378, 45.9863024], [7.7596207, 45.9862945], [7.7591755, 45.9862508], [7.7587067, 45.9862977],
            [7.7583986, 45.9863477], [7.7581823, 45.9864617], [7.7580045, 45.9865218], [7.7574837, 45.9865957], [7.7573186, 45.9866602],
            [7.7571091, 45.9867757], [7.7568174, 45.9869724], [7.7561505, 45.9872855], [7.7557415, 45.9874989], [7.7554893, 45.9879722],
            [7.755543, 45.9883077], [7.7556543, 45.9886784], [7.7556491, 45.9888539], [7.7556248, 45.9889842], [7.7556717, 45.9891752],
            [7.7557645, 45.9896233], [7.7556141, 45.9897504], [7.7555246, 45.9899586], [7.7554449, 45.9902062], [7.7553896, 45.990357],
            [7.7553929, 45.9905832], [7.7553936, 45.9906327], [7.7552867, 45.9909147], [7.75517, 45.9910909], [7.7551227, 45.9912185],
            [7.7549057, 45.9914517], [7.7548283, 45.9915109], [7.7547718, 45.9915432], [7.7546728, 45.9915725], [7.7545818, 45.9915956],
            [7.7545112, 45.9916311], [7.7544701, 45.9916712], [7.7544473, 45.9917563], [7.7545328, 45.9919668], [7.7545629, 45.992124],
            [7.7545679, 45.9921399], [7.7546391, 45.9923651], [7.7548587, 45.9926506], [7.7548815, 45.9926923], [7.7548908, 45.9927316],
            [7.7548865, 45.9927499], [7.7548695, 45.9927682], [7.7548196, 45.9927842]]
    }
];

const SLED_HALF = 3;                // the track's half width (as on the piste map)
const RACK_ALONG = 40;              // metres down the run to the rack (clear of the railway's platform)
const RACK_SIDE = 4.5;              // ...and to the side of the track
const RACK_REACH = 10;              // how close to the rack to take a sled
const RETURN_REACH = 30;            // ...and to the bottom's rack to give it back
const OFF_TRACK = SLED_HALF + 1.5;  // further than this from the line: off the track
const STUCK_TIME = 1.5;             // seconds pushing (W) and not moving, off the track, before you drag the sled back

// The sleds' wood and steel
const ASH: RGB = [178, 128, 74];
const ASH_DARK: RGB = [140, 96, 52];
const STEEL: RGB = [120, 124, 132];
const ROPE: RGB = [196, 40, 30];
const POST: RGB = [96, 70, 46];

// A run's line in local metres, its corners rounded into curves. The map
// draws a run as straight pieces meeting at corners; at a sharp corner
// the inside edge of the track took its height from both pieces, and the
// snow there stepped up and down (a little ramp, 48° at 1,057 m down
// Rotenboden). Real runs are built round in their bends: each corner
// becomes an arc as wide as the pieces either side allow.
const BEND_RADIUS = 30;             // m: the widest a bend is rounded
const BEND_STEP = 4;                // degrees of turn between points in a bend
function runLine(run: SledRunMap, origin: { lat: number; lon: number }): Point[] {
    const raw = run.line.map(([lon, lat]) => toLocal(origin, lon, lat));
    const out: Point[] = [raw[0]];
    for (let i = 1; i < raw.length - 1; i++) {
        const [px, pz] = raw[i - 1], [cx, cz] = raw[i], [nx, nz] = raw[i + 1];
        const l1 = Math.hypot(cx - px, cz - pz), l2 = Math.hypot(nx - cx, nz - cz);
        if (l1 < 1e-3 || l2 < 1e-3) continue;
        const ux = (cx - px) / l1, uz = (cz - pz) / l1, vx = (nx - cx) / l2, vz = (nz - cz) / l2;
        const turn = Math.acos(Math.max(-1, Math.min(1, ux * vx + uz * vz)));
        if (turn < 0.03) { out.push(raw[i]); continue; }
        // (the curve starts and ends where the corner's arc meets each piece)
        const t = Math.min(BEND_RADIUS * Math.tan(turn / 2), l1 * 0.45, l2 * 0.45);
        const ax = cx - ux * t, az = cz - uz * t, bx = cx + vx * t, bz = cz + vz * t;
        const n = Math.max(2, Math.ceil(turn * 180 / Math.PI / BEND_STEP));
        for (let k = 0; k <= n; k++) {
            const f = k / n, g = 1 - f;
            out.push([g * g * ax + 2 * g * f * cx + f * f * bx, g * g * az + 2 * g * f * cz + f * f * bz]);
        }
    }
    out.push(raw[raw.length - 1]);
    return out;
}

// The runs as narrow pistes on the map, before the ground is built
// (so they're packed: groomed, levelled across)
export function addSledPistes(slug: string, origin: { lat: number; lon: number }, pistes: Piste[]) {
    for (const run of RUNS) {
        if (run.slug !== slug) continue;
        pistes.push({
            id: run.osm, name: run.name, ref: '', difficulty: 'sled', area: false, groomed: true,
            points: runLine(run, origin)
        });
    }
}

// A wooden Davos sled, about 1.1 m long, round the point under the
// rider's hips: two ash runners shod with steel, flat under the seat and
// curving up at the front into horns that come back to the seat rails,
// three pairs of struts, the slats of the seat, a red pull rope.
// (+z forward, +y up; `y0` lifts it, `pitch` tips it nose-up, for the
// ones leaning on the rack)
function buildSled(b: MeshBuilder, place: (p: Vec3Tuple) => Vec3Tuple = p => p) {
    const SEAT_BACK = -0.4, SEAT_FRONT = 0.5;
    const HALF = 0.2;
    for (const side of [1, -1]) {
        const x = side * HALF;
        // the runner: flat, then up round the front and back to the seat rail
        const runner: Vec3Tuple[] = [];
        runner.push([x, 0.025, -0.44]);
        runner.push([x, 0.02, -0.3]);
        for (let z = -0.2; z <= 0.5; z += 0.1) runner.push([x, 0.02, z]);
        for (let k = 1; k <= 8; k++) {
            const a = k / 8 * Math.PI * 0.95;
            runner.push([x, 0.02 + 0.11 * (1 - Math.cos(a)), 0.5 + 0.16 * Math.sin(a)]);
        }
        runner.push([x, SLED_SEAT - 0.03, SEAT_FRONT + 0.06]);
        b.addTube(runner.map(place), 0.02, 6, ASH);
        // its steel shoe
        b.addTube(runner.slice(0, 12).map(([px, py, pz]) => place([px, py - 0.017, pz])), 0.008, 5, STEEL);
        // the seat rail
        b.addBeam(place([x, SLED_SEAT - 0.03, SEAT_BACK]), place([x, SLED_SEAT - 0.03, SEAT_FRONT + 0.06]), 0.018, ASH_DARK, 6);
        // the struts, from the runner up to the rail
        for (const z of [-0.34, 0.06, 0.42]) b.addBeam(place([x, 0.03, z]), place([x, SLED_SEAT - 0.04, z]), 0.016, ASH_DARK, 6);
    }
    // the cross bars under the seat, front and back
    for (const z of [-0.34, 0.42]) b.addBeam(place([HALF, SLED_SEAT - 0.06, z]), place([-HALF, SLED_SEAT - 0.06, z]), 0.014, ASH_DARK, 6);
    // the seat: slats along it
    for (let i = 0; i < 5; i++) {
        const x = -0.16 + i * 0.08;
        const centre = place([x, SLED_SEAT - 0.006, (SEAT_BACK + SEAT_FRONT) / 2]);
        const front = place([x, SLED_SEAT - 0.006, SEAT_FRONT]), back = place([x, SLED_SEAT - 0.006, SEAT_BACK]);
        // (a slat is a thin board: a flat tube, near enough, laid along the seat)
        b.addTube([back, centre, front], 0.012, 4, i % 2 ? ASH : [188, 138, 82]);
    }
    // the pull rope, from horn to horn, lying on the seat's front
    const rope: Vec3Tuple[] = [];
    for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        rope.push([HALF * (1 - 2 * t), SLED_SEAT + 0.005 - 0.03 * Math.sin(Math.PI * t), 0.62 - 0.14 * Math.sin(Math.PI * t)]);
    }
    b.addTube(rope.map(place), 0.007, 5, ROPE);
}

function plainMaterial(): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuseVertexColor = true;
    m.useMetalness = true;
    m.metalness = 0;
    m.gloss = 0.4;
    m.update();
    return m;
}

// The run's sign: purple, as its line on the map, the way down and how far
function signTexture(run: SledRunMap, length: number): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024; canvas.height = 320;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#7e36a4';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(14, 14, canvas.width - 28, 6);
    ctx.fillRect(14, canvas.height - 20, canvas.width - 28, 6);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 86px Arial, Helvetica, sans-serif';
    ctx.fillText(run.name.toUpperCase(), canvas.width / 2, 100);
    ctx.font = 'bold 64px Arial, Helvetica, sans-serif';
    ctx.fillText(`${run.from.toUpperCase()}  →  ${run.to.toUpperCase()}  ·  ${(length / 1000).toFixed(1)} KM`, canvas.width / 2, 216);
    return canvasTexture(canvas, `${run.name} sign`, true);
}

export interface PlacedRun {
    run: SledRunMap;
    line: Point[];
    along: number[];
    rack: { x: number; z: number };     // where you take a sled (the top)
    back: { x: number; z: number };     // where you give it back (the bottom)
}

export class SledRuns {
    private readonly ground: ResortGround;
    readonly runs: PlacedRun[] = [];
    private readonly sled: pc.Entity;   // yours, under you while you sled
    private hint = '';
    private wasPressed = false;
    private onRun: PlacedRun | null = null;
    private wasCrashed = false;
    private stuckSince = 0;            // when you started pushing without moving (0 = you aren't)

    constructor(ground: ResortGround) {
        this.ground = ground;
        const origin = ground.resort.origin;
        const material = plainMaterial();
        const racks = new MeshBuilder();
        for (const run of RUNS) {
            if (run.slug !== ground.resort.slug) continue;
            const line = runLine(run, origin);
            const along = [0];
            for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
            const length = along[along.length - 1];
            // (cut into the hillside: always downhill, banked in the bends)
            ground.gradeSledRun(line, SLED_HALF);
            const top = this.beside(line, along, RACK_ALONG, RACK_SIDE);
            const bottom = this.beside(line, along, length - 12, RACK_SIDE);
            const placed: PlacedRun = { run, line, along, rack: { x: top.x, z: top.z }, back: { x: bottom.x, z: bottom.z } };
            this.runs.push(placed);
            this.buildRack(racks, top, 3);
            this.buildRack(racks, bottom, 1);
            this.buildSign(run, length, top);
        }
        if (racks.vertexCount) {
            const e = new pc.Entity('Sled racks');
            e.addComponent('render', { meshInstances: [new pc.MeshInstance(racks.toMesh(app.graphicsDevice), material)], castShadows: true, receiveShadows: true });
            app.root.addChild(e);
        }

        // your sled: built round the point under your hips (the skier's feet point)
        const mine = new MeshBuilder();
        buildSled(mine);
        this.sled = new pc.Entity('Your sled');
        this.sled.addComponent('render', { meshInstances: [new pc.MeshInstance(mine.toMesh(app.graphicsDevice), material)], castShadows: true, receiveShadows: true });
        this.sled.enabled = false;
        skier.addChild(this.sled);
    }

    // A point beside the run, `s` metres down it, `side` metres to its right;
    // and the run's heading there
    beside(line: Point[], along: number[], s: number, side: number) {
        let i = 1;
        while (i < line.length - 1 && along[i] < s) i++;
        const [ax, az] = line[i - 1], [bx, bz] = line[i];
        const l = Math.hypot(bx - ax, bz - az) || 1;
        const t = Math.max(0, Math.min(1, (s - along[i - 1]) / l));
        const dx = (bx - ax) / l, dz = (bz - az) / l;
        // (the right of a heading h: x = -cos h, z = sin h)
        return {
            x: ax + (bx - ax) * t - dz * side, z: az + (bz - az) * t + dx * side,
            onX: ax + (bx - ax) * t, onZ: az + (bz - az) * t,
            heading: Math.atan2(dx, dz) * 180 / Math.PI
        };
    }

    // A wooden rack: two posts and a rail, sleds leaning on it nose up
    private buildRack(b: MeshBuilder, at: { x: number; z: number; heading: number }, sleds: number) {
        const g = this.ground;
        const h = at.heading * Math.PI / 180;
        const fx = Math.sin(h), fz = Math.cos(h);       // along the run
        const rx = -fz, rz = fx;                        // ...and across it, away from the track
        const y = g.surfaceHeight(at.x, at.z);
        const world = (along: number, up: number, out: number): Vec3Tuple =>
            [at.x + fx * along + rx * out, y + up, at.z + fz * along + rz * out];
        for (const along of [-1.3, 1.3]) b.addBeam(world(along, -0.3, 0.5), world(along, 1.05, 0.5), 0.05, POST, 6);
        b.addBeam(world(-1.45, 0.95, 0.5), world(1.45, 0.95, 0.5), 0.04, POST, 6);
        // the sleds: standing on their tails, leaning back on the rail
        for (let k = 0; k < sleds; k++) {
            const a = -0.85 + k * 0.85;
            const tilt = 62 * Math.PI / 180;
            // (the sled's own frame: x across the rack; its length up the
            // lean from the tail on the snow, the horns on the rail; its
            // seat facing out)
            const foot = 0.5 - 1.08 * Math.cos(tilt);
            const place = ([px, py, pz]: Vec3Tuple): Vec3Tuple => {
                const s = pz + 0.45;
                return world(a + px, s * Math.sin(tilt) + py * Math.cos(tilt), foot + s * Math.cos(tilt) - py * Math.sin(tilt));
            };
            buildSled(b, place);
        }
    }

    private buildSign(run: SledRunMap, length: number, at: { x: number; z: number; heading: number }) {
        const g = this.ground;
        const h = at.heading * Math.PI / 180;
        const fx = Math.sin(h), fz = Math.cos(h);
        const rx = -fz, rz = fx;
        // two posts at the rack's uphill end, the board between them, facing up the run
        const cx = at.x - fx * 2.6 + rx * 0.5, cz = at.z - fz * 2.6 + rz * 0.5;
        const y = g.surfaceHeight(cx, cz);
        const posts = new MeshBuilder();
        for (const s of [-0.95, 0.95]) posts.addBeam([cx + rx * s, y - 0.3, cz + rz * s], [cx + rx * s, y + 2.35, cz + rz * s], 0.045, POST, 6);
        const p = new pc.Entity(`${run.name} sign posts`);
        p.addComponent('render', { meshInstances: [new pc.MeshInstance(posts.toMesh(app.graphicsDevice), plainMaterial())], castShadows: true });
        app.root.addChild(p);
        const material = new pc.StandardMaterial();
        material.diffuseMap = signTexture(run, length);
        material.cull = pc.CULLFACE_NONE;
        material.update();
        const board = new pc.Entity(`${run.name} sign`);
        board.addComponent('render', { type: 'plane', castShadows: true });
        board.render!.meshInstances[0].material = material;
        board.setPosition(cx, y + 1.95, cz);
        // (a plane lies flat: stood up, its face looking up the run)
        board.setEulerAngles(90, at.heading + 180, 0);
        board.setLocalScale(2.1, 1, 0.66);
        app.root.addChild(board);
    }

    private setHint(text: string) {
        if (text !== this.hint) { this.hint = text; showHint(text); }
    }

    // (before the lifts and railways: on a sled, E is the sled's)
    update(input: PlayerInput) {
        const pressed = input.board && !this.wasPressed;
        this.wasPressed = input.board;

        if (player.sledding) {
            input.board = false;
            this.sled.enabled = true;
            // (the sled stays flat on the snow while you lean into the turn)
            this.sled.setLocalEulerAngles(0, 0, -player.carvingLean);
            const run = this.onRun;
            // Crashed off the track (into a pole, over the wall), or stuck
            // in the deep snow beside it: you get up and drag the sled
            // back onto the track, facing down the run
            const crashed = player.crashTimer > 0;
            const crashEnded = this.wasCrashed && !crashed;
            this.wasCrashed = crashed;
            const now = performance.now() / 1000;
            const pushing = !crashed && !player.airborne && player.tucking && player.speed < 0.4;
            if (!pushing) this.stuckSince = 0;
            else if (!this.stuckSince) this.stuckSince = now;
            const stuck = this.stuckSince > 0 && now - this.stuckSince > STUCK_TIME;
            if (run && (crashEnded || stuck)) {
                const near = this.nearest(run);
                if (near.distance > OFF_TRACK && near.along < run.along[run.along.length - 1] - RETURN_REACH) {
                    this.backOnTrack(run, near.along);
                    return;
                }
                this.stuckSince = 0;
            }
            const atBottom = run ? Math.hypot(player.x - run.back.x, player.z - run.back.z) < RETURN_REACH : false;
            const stopped = player.speed < 1 && !player.airborne;
            if (pressed) {
                if (!stopped) showTrick('STOP FIRST (S), THEN E TO GET OFF', 1.4);
                else {
                    this.getOff();
                    showTrick(atBottom && run ? `SLED BACK IN THE RACK  ·  ${run.run.to.toUpperCase()}` : 'OFF THE SLED  ·  SKIS ON', 2);
                    this.setHint('');
                    return;
                }
            }
            this.setHint(stopped ? (atBottom ? 'PRESS E TO PUT THE SLED BACK IN THE RACK' : 'PRESS E TO GET OFF THE SLED') : '');
            return;
        }
        this.sled.enabled = false;

        // near a rack at the top: offer a sled
        if (player.riding || player.onCarpet || player.queued || player.towed >= 0 || player.airborne || player.gliding || player.wingsuit
            || player.climbing || player.indoors || player.crashTimer > 0 || player.akja || player.skiJumper) {
            if (this.hint) this.setHint('');
            return;
        }
        let best: PlacedRun | null = null;
        for (const run of this.runs) {
            if (Math.hypot(player.x - run.rack.x, player.z - run.rack.z) < RACK_REACH) best = run;
        }
        if (!best) { if (this.hint) this.setHint(''); return; }
        if (!isOpen('sled')) { this.setHint(lockedText('sled')); return; }
        if (player.speed > 3) { this.setHint('SLOW DOWN TO TAKE A SLED'); return; }
        this.setHint(`PRESS E TO TAKE A SLED  ·  ${best.run.from.toUpperCase()} → ${best.run.to.toUpperCase()}`);
        if (pressed) {
            input.board = false;
            this.takeSled(best);
        }
    }

    // The nearest point of a run's line: how far down it, how far away
    private nearest(run: PlacedRun): { along: number; distance: number } {
        let best = Infinity, along = 0;
        for (let i = 1; i < run.line.length; i++) {
            const [ax, az] = run.line[i - 1], [bx, bz] = run.line[i];
            const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
            const t = Math.max(0, Math.min(1, ((player.x - ax) * dx + (player.z - az) * dz) / l2));
            const d = Math.hypot(player.x - ax - dx * t, player.z - az - dz * t);
            if (d < best) { best = d; along = run.along[i - 1] + t * Math.sqrt(l2); }
        }
        return { along, distance: best };
    }

    // On the track again (where you left it), sitting on the sled facing down the run
    private backOnTrack(run: PlacedRun, along: number) {
        const on = this.beside(run.line, run.along, along, 0);
        player.x = on.onX;
        player.z = on.onZ;
        player.y = this.ground.surfaceHeight(on.onX, on.onZ);
        player.heading = on.heading;
        player.speed = 0;
        player.crashTimer = 0;
        player.carvingLean = 0;
        this.stuckSince = 0;
        this.wasCrashed = false;
        showTrick('BACK ON THE TRACK', 1.6);
    }

    // Sit down on a sled on the track by the rack, facing down the run
    private takeSled(run: PlacedRun) {
        const on = this.beside(run.line, run.along, RACK_ALONG + 2, 0);
        player.x = on.onX;
        player.z = on.onZ;
        player.y = this.ground.surfaceHeight(on.onX, on.onZ);
        player.heading = on.heading;
        player.speed = 0;
        player.onFoot = false;
        player.walkSpeed = 0;
        player.skinning = false;
        player.gearChange = '';
        player.landedRotation = 0;
        player.carvingLean = 0;
        player.jumpCharge = 0;
        player.sledding = true;
        this.onRun = run;
        this.sled.enabled = true;
        this.setHint('');
        showTrick(`${run.run.name.toUpperCase()}  ·  A D STEER  ·  S BRAKE  ·  W PUSH`, 3);
    }

    private getOff() {
        player.sledding = false;
        player.speed = 0;
        player.carvingLean = 0;
        this.sled.enabled = false;
        this.onRun = null;
    }
}
