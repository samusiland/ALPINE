import * as pc from 'playcanvas';
import { app } from '../engine';
import { trackMaterial } from '../materials';
import { clockMinutes } from '../dayClock';
import { freshSnow, weatherAt } from '../weatherCycle';
import { powderTrackMesh } from '../effects/skiTracks';
import type { Person, ResortSkiers } from './resortSkiers.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// FREERIDERS ON A POWDER DAY
// After a good snowfall the keen ones are out early: skiers dropping
// into the untracked slopes between the pistes, linking quick turns
// straight down the fall line, and leaving their tracks in the fresh
// snow: a pair of trenches snaking down each face. As the day goes on
// the faces near the lifts get more and more tracked out, as they do
// for real. Their tracks stay until it snows again.
// Only open slopes: not through forest, not over rock.
// --------------------------------------------------

const POWDER_FROM = 8;              // cm of fresh snow: a powder day
const AT_ONCE = 4;                  // freeriders out at once
const SPEED = 13;                   // m/s down the slope
const TURN_LENGTH = 15;             // metres for one turn (left and right: two)
const SWING = 0.55;                 // radians either side of the fall line
const NEAR = [250, 1100];           // metres from you that they start
const MOST_TRACKS = 30;             // the oldest go beyond this
const REBUILD = 0.4;                // seconds between redrawing a growing track

interface Rider {
    person: Person;
    path: { x: number; z: number }[];
    at: number;                     // metres along the path
    track: pc.Entity | null;
    drawnTo: number;                // the track's length when last drawn
    redraw: number;
    done: boolean;
}

export class Freeriders {
    private readonly ground: ResortGround;
    private readonly skiers: ResortSkiers;
    private readonly forestAt: (x: number, z: number) => number;
    private readonly riders: Rider[] = [];
    private readonly tracks: pc.Entity[] = [];
    private nextIn = 5;
    private made = 0;

    constructor(ground: ResortGround, skiers: ResortSkiers, forestAt: (x: number, z: number) => number) {
        this.ground = ground;
        this.skiers = skiers;
        this.forestAt = forestAt;
    }

    private powderDay(): boolean {
        const at = clockMinutes();
        const w = weatherAt();
        return freshSnow() >= POWDER_FROM && at > 9 * 60 && at < 15.5 * 60 && w !== 'blizzard';
    }

    update(dt: number, camera: pc.Vec3) {
        dt = Math.min(dt, 0.1);
        this.nextIn -= dt;
        if (this.nextIn <= 0) {
            this.nextIn = 3;
            if (this.powderDay() && this.riders.filter(r => !r.done).length < AT_ONCE && this.start(camera)) {
                this.nextIn = 15 + Math.random() * 30;
            }
        }
        for (const r of [...this.riders]) {
            if (!r.done) this.ride(r, dt);
            r.person.place(this.ground, dt);
            // (at the bottom they wait for friends, and go once you're away)
            // (or your race is on this piste)
            if (r.done && Math.hypot(r.person.x - camera.x, r.person.z - camera.z) > 250 || this.skiers.closedAt(r.person.x, r.person.z)) {
                r.person.remove();
                this.riders.splice(this.riders.indexOf(r), 1);
            }
        }
    }

    // A fresh line down an open slope near you (false: none found)
    private start(camera: pc.Vec3): boolean {
        for (let tries = 0; tries < 30; tries++) {
            const a = Math.random() * Math.PI * 2;
            const r = NEAR[0] + Math.random() * (NEAR[1] - NEAR[0]);
            const x = camera.x + Math.cos(a) * r, z = camera.z + Math.sin(a) * r;
            if (this.ground.surfaceHeight(x, z) < 2100 || !this.open(x, z)) continue;
            const slope = this.gradient(x, z);
            const steep = Math.hypot(slope.x, slope.z);
            if (steep < 0.45 || steep > 0.95) continue;         // ~24° to ~44°
            const path = this.plan(x, z);
            if (!path) continue;
            const person = this.skiers.makeAdult(this.made++ * 5 + 2);
            person.snap(path[0].x, path[0].z, Math.atan2(path[1].x - path[0].x, path[1].z - path[0].z) * 180 / Math.PI);
            person.root.enabled = true;
            this.riders.push({ person, path, at: 0, track: null, drawnTo: 0, redraw: 0, done: false });
            return true;
        }
        return false;
    }

    // Untracked deep snow: off the pistes, no rock, no trees
    private open(x: number, z: number): boolean {
        return !this.ground.pisteHit(x, z) && this.ground.rockAt(x, z) < 0.35 && this.forestAt(x, z) < 0.2;
    }

    // Uphill direction and steepness (rise per metre)
    private gradient(x: number, z: number): { x: number; z: number } {
        const h = (px: number, pz: number) => this.ground.surfaceHeight(px, pz);
        return { x: (h(x + 2, z) - h(x - 2, z)) / 4, z: (h(x, z + 2) - h(x, z - 2)) / 4 };
    }

    // Turns down the fall line, a metre at a time, until the slope runs
    // out, or there's a piste, rock or forest ahead
    private plan(x: number, z: number): { x: number; z: number }[] | null {
        const path = [{ x, z }];
        let phase = Math.random() * Math.PI * 2, flat = 0;
        for (let step = 0; step < 900; step++) {
            const g = this.gradient(x, z);
            const steep = Math.hypot(g.x, g.z);
            if (steep < 0.17) { if (++flat > 25) break; } else flat = 0;
            const down = Math.atan2(-g.x, -g.z);
            phase += Math.PI * 2 / (TURN_LENGTH * 2);
            const dir = down + Math.sin(phase) * SWING;
            x += Math.sin(dir);
            z += Math.cos(dir);
            if (!this.open(x, z)) break;
            path.push({ x, z });
        }
        return path.length > 120 ? path : null;
    }

    private ride(r: Rider, dt: number) {
        r.at = Math.min(r.path.length - 1, r.at + SPEED * dt);
        const i = Math.floor(r.at), k = r.at - i;
        const a = r.path[i], b = r.path[Math.min(r.path.length - 1, i + 1)];
        r.person.moveTo(a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k, dt, SPEED);
        if (r.at >= r.path.length - 1) r.done = true;
        // their track, behind them
        r.redraw -= dt;
        if (r.redraw <= 0 || r.done) {
            r.redraw = REBUILD;
            const to = Math.max(0, Math.floor(r.at) - 1);
            if (to > r.drawnTo + 2) {
                r.drawnTo = to;
                this.drawTrack(r, r.path.slice(0, to + 1));
            }
        }
    }

    private drawTrack(r: Rider, path: { x: number; z: number }[]) {
        const mesh = powderTrackMesh(path);
        if (!r.track) {
            r.track = new pc.Entity('Freerider track');
            r.track.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, trackMaterial)], castShadows: false });
            app.root.addChild(r.track);
            this.tracks.push(r.track);
            // (the oldest tracks go)
            while (this.tracks.length > MOST_TRACKS) this.tracks.shift()!.destroy();
        } else {
            const old = r.track.render!.meshInstances[0].mesh;
            r.track.render!.meshInstances = [new pc.MeshInstance(mesh, trackMaterial)];
            old?.destroy();
        }
    }

    // New snow covers their tracks
    clearTracks() {
        for (const t of this.tracks) t.destroy();
        this.tracks.length = 0;
        for (const r of this.riders) r.track = null;
    }

    // For tests
    get state() {
        return { riders: this.riders.map(r => ({ at: Math.round(r.at), of: r.path.length, done: r.done, x: r.person.x, z: r.person.z })), tracks: this.tracks.length, powderDay: this.powderDay() };
    }
}
