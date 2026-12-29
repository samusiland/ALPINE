import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import type { RGB } from '../meshBuilder';
import { blend, fallen, skiing } from './figure.ts';
import { Body } from './people.ts';
import { dressOf, type Look } from './resortSkiers.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// ON THE COURSE WITH YOU
//   THE RIVAL (a 1v1 duel): another racer, skiing the same gates at the
//     same time as you, at their own pace. They take the racing line,
//     close round the inside pole of every gate, and they can make a
//     mistake too: now and then one goes down.
//   YOUR GHOST: your best run on this course, recorded as you skied it
//     and played back beside you, see-through, so you can race yourself.
// Neither is solid: you ski through them.
// --------------------------------------------------

// What the racer needs from a race: its line, how far along each point
// is, a perfect run's time at each point, and its gates
export interface Course {
    line: Point[];
    along: number[];
    ideal: number[];
    length: number;
    gates: { along: number; offset: number; width: number }[];
}

// Speed suits in the team colours
export const TEAM: Record<string, { suit: RGB; trim: RGB; helmet: RGB }> = {
    SUI: { suit: [205, 22, 30], trim: [245, 245, 245], helmet: [205, 22, 30] },
    AUT: { suit: [230, 230, 232], trim: [200, 20, 30], helmet: [200, 20, 30] },
    ITA: { suit: [25, 80, 170], trim: [245, 245, 245], helmet: [25, 80, 170] },
    FRA: { suit: [20, 40, 110], trim: [210, 30, 40], helmet: [245, 245, 245] },
    SWE: { suit: [20, 90, 170], trim: [250, 205, 0], helmet: [250, 205, 0] },
    NOR: { suit: [190, 20, 40], trim: [20, 40, 110], helmet: [245, 245, 245] },
    GER: { suit: [30, 30, 34], trim: [220, 30, 30], helmet: [250, 205, 0] },
    CAN: { suit: [200, 20, 30], trim: [245, 245, 245], helmet: [30, 30, 34] },
    SLO: { suit: [20, 120, 70], trim: [245, 245, 245], helmet: [20, 60, 140] },
    POL: { suit: [245, 245, 245], trim: [210, 20, 40], helmet: [210, 20, 40] },
    USA: { suit: [25, 35, 90], trim: [200, 30, 40], helmet: [245, 245, 245] }
};

// ---------- A FIGURE ON THE COURSE ----------

class Figure {
    readonly root = new pc.Entity('Racer');
    private readonly tilt = new pc.Entity('tilt');
    private readonly body = new pc.Entity('body');
    private pitch = NaN;

    private readonly figure: Body;

    constructor(look: Look, material?: pc.Material) {
        this.figure = new Body(dressOf(look), { name: 'racing', pose: () => skiing(0, 0.7) }, material);
        this.body.addChild(this.figure.entity);
        this.tilt.addChild(this.body);
        this.root.addChild(this.tilt);
        this.root.enabled = false;
        app.root.addChild(this.root);
    }

    show(on: boolean) {
        this.root.enabled = on;
        if (!on) this.pitch = NaN;
    }

    // `down`: 0 skiing .. 1 lying in the snow (a crash)
    place(ground: ResortGround, x: number, z: number, heading: number, lean: number, dt: number, down = 0, y?: number) {
        const rad = heading * Math.PI / 180, fx = Math.sin(rad), fz = Math.cos(rad);
        const rise = (ground.surfaceHeight(x + fx * 0.8, z + fz * 0.8) - ground.surfaceHeight(x - fx * 0.8, z - fz * 0.8)) / 1.6;
        const pitch = -Math.atan(rise) * 180 / Math.PI;
        this.pitch = Number.isNaN(this.pitch) ? pitch : this.pitch + (pitch - this.pitch) * Math.min(1, 6 * dt);
        const height = y ?? ground.surfaceHeight(x, z) + ground.drawnLift(x, z);
        this.root.setPosition(x, height, z);
        this.root.setEulerAngles(0, heading, 0);
        this.tilt.setLocalEulerAngles(this.pitch, 0, lean * (1 - down));
        this.body.setLocalEulerAngles(0, 0, 80 * down);
        this.body.setLocalPosition(0, 0.15 * down, 0);
        // (a racer's stance: low, the hands ahead, lower still in a turn)
        const c = cameraEntity.getPosition();
        if (this.figure.detail(Math.hypot(x - c.x, height - c.y, z - c.z))) {
            skiing(lean * (1 - down), 0.65 + 0.25 * Math.min(1, Math.abs(lean) / 35), this.figure.pose);
            if (down > 0) blend(this.figure.pose, fallen(3), down);
            this.figure.show();
        }
    }

    get position(): pc.Vec3 {
        return this.root.getPosition();
    }
}

// ---------- THE RIVAL ----------

export class RivalRacer {
    private readonly ground: ResortGround;
    private readonly figures = new Map<string, Figure>();
    private figure: Figure | null = null;
    private readonly tag: HTMLDivElement;
    private course: Course | null = null;
    private keys: { along: number; offset: number }[] = [];
    private runTime = 0;            // seconds for the whole course
    private fallAt = Infinity;      // metres along where they crash (Infinity: a clean run)
    private heading = 0;
    private lean = 0;
    private turnRate = 0;
    private lastX = 0; private lastZ = 0;
    private down = 0;
    private slide = { x: 0, z: 0, vx: 0, vz: 0 };
    name = '';
    nation = '';
    finished = false;
    crashed = false;

    constructor(ground: ResortGround) {
        this.ground = ground;
        this.tag = document.createElement('div');
        this.tag.className = 'rival-tag';
        document.querySelector('#hud')!.appendChild(this.tag);
        app.on('prerender', () => this.placeTag());
    }

    // Ready in the start house: `time` is how long their run will take;
    // `fallAt` metres along they crash (Infinity: they don't)
    start(course: Course, name: string, nation: string, time: number, fallAt: number) {
        this.course = course;
        this.name = name;
        this.nation = nation;
        this.runTime = time;
        this.fallAt = fallAt;
        this.finished = false;
        this.crashed = false;
        this.down = 0;
        this.turnRate = 0;
        this.lean = 0;
        // the racing line: close round the inside pole of every gate
        // (starting beside you, not inside you: then onto the line)
        this.keys = [{ along: 0, offset: 2.4 }];
        for (const g of course.gates) {
            const inside = g.offset - Math.sign(g.offset) * Math.max(0, g.width / 2 - 0.9);
            this.keys.push({ along: g.along, offset: inside });
        }
        this.keys.push({ along: course.length, offset: 0 });
        this.figure?.show(false);
        this.figure = this.figureFor(nation);
        const p = this.at(0);
        this.heading = p.heading;
        this.lastX = p.x; this.lastZ = p.z;
        this.figure.show(true);
        this.figure.place(this.ground, p.x, p.z, p.heading, 0, 1);
        this.tag.textContent = `${name.toUpperCase()} · ${nation}`;
    }

    stop() {
        this.course = null;
        this.figure?.show(false);
        this.tag.style.display = 'none';
    }

    get racing(): boolean {
        return !!this.course;
    }

    // Their time at a point of the course (as they ski it)
    timeAt(along: number): number {
        const c = this.course!;
        const i = Math.max(1, upper(c.along, along));
        const t = (along - c.along[i - 1]) / (c.along[i] - c.along[i - 1] || 1);
        const ideal = c.ideal[i - 1] + (c.ideal[i] - c.ideal[i - 1]) * Math.max(0, Math.min(1, t));
        return ideal / c.ideal[c.ideal.length - 1] * this.runTime;
    }

    get time(): number {
        return this.runTime;
    }

    // Where they are `t` seconds after GO (held in the start before it)
    update(t: number, dt: number) {
        const c = this.course;
        if (!c || !this.figure) return;
        if (this.crashed) {
            // sliding to a stop, then lying there
            this.down = Math.min(1, this.down + dt * 3);
            const k = Math.exp(-2 * dt);
            this.slide.vx *= k; this.slide.vz *= k;
            this.slide.x += this.slide.vx * dt; this.slide.z += this.slide.vz * dt;
            this.figure.place(this.ground, this.slide.x, this.slide.z, this.heading, 0, dt, this.down);
            return;
        }
        const along = this.alongAt(Math.max(0, t));
        if (along >= this.fallAt) {
            this.crashed = true;
            const r = this.heading * Math.PI / 180, v = this.speedAt(along);
            const p = this.at(along);
            this.slide = { x: p.x, z: p.z, vx: Math.sin(r) * v * 0.8, vz: Math.cos(r) * v * 0.8 };
            return;
        }
        if (t >= this.runTime) this.finished = true;
        const p = this.at(along);
        if (dt > 0) {
            const moved = Math.hypot(p.x - this.lastX, p.z - this.lastZ);
            if (moved > 0.02) {
                const want = Math.atan2(p.x - this.lastX, p.z - this.lastZ) * 180 / Math.PI;
                const change = ((want - this.heading) % 360 + 540) % 360 - 180;
                const turn = change * (1 - Math.exp(-10 * dt));
                this.heading += turn;
                this.turnRate += (turn / dt - this.turnRate) * Math.min(1, 5 * dt);
            }
            const pace = moved / dt;
            const lean = Math.atan(pace * this.turnRate * Math.PI / 180 / 9.81) * 180 / Math.PI;
            this.lean += (Math.max(-50, Math.min(50, -lean)) - this.lean) * Math.min(1, 8 * dt);
        }
        this.lastX = p.x; this.lastZ = p.z;
        this.figure.place(this.ground, p.x, p.z, this.heading, this.lean, dt);
    }

    // How far along they are at `t`: a perfect run's pace, stretched to
    // their time; past the finish they glide on and stop
    private alongAt(t: number): number {
        const c = this.course!;
        const scale = this.runTime / c.ideal[c.ideal.length - 1];
        if (t < this.runTime) {
            const target = t / scale;
            const i = Math.max(1, upper(c.ideal, target));
            const u = (target - c.ideal[i - 1]) / (c.ideal[i] - c.ideal[i - 1] || 1);
            return c.along[i - 1] + (c.along[i] - c.along[i - 1]) * Math.max(0, Math.min(1, u));
        }
        const v = this.speedAt(c.length - 1);
        return c.length + v * 2.5 * (1 - Math.exp(-(t - this.runTime) / 2.5));
    }

    private speedAt(along: number): number {
        const c = this.course!;
        const scale = this.runTime / c.ideal[c.ideal.length - 1];
        const i = Math.max(1, Math.min(c.along.length - 1, upper(c.along, along)));
        return (c.along[i] - c.along[i - 1]) / Math.max(1e-3, (c.ideal[i] - c.ideal[i - 1]) * scale);
    }

    // The point of the racing line `along` metres down (past the end: straight on)
    private at(along: number): { x: number; z: number; heading: number } {
        const c = this.course!;
        const a = Math.min(along, c.length);
        let k = 1;
        while (k < this.keys.length - 1 && this.keys[k].along < a) k++;
        const k0 = this.keys[k - 1], k1 = this.keys[k];
        const u = Math.max(0, Math.min(1, (a - k0.along) / (k1.along - k0.along || 1)));
        const offset = k0.offset + (k1.offset - k0.offset) * (0.5 - 0.5 * Math.cos(Math.PI * u));
        const p = pointOn(c.line, c.along, a);
        const beyond = Math.max(0, along - c.length);
        return { x: p.x + p.rx * offset + p.dx * beyond, z: p.z + p.rz * offset + p.dz * beyond, heading: Math.atan2(p.dx, p.dz) * 180 / Math.PI };
    }

    private figureFor(nation: string): Figure {
        let f = this.figures.get(nation);
        if (!f) {
            const team = TEAM[nation] ?? TEAM.SUI;
            f = new Figure({ jacket: team.suit, pants: team.suit, helmet: team.helmet, skis: team.trim, poles: true, cut: 'race' });
            this.figures.set(nation, f);
        }
        return f;
    }

    // The name over their head
    private placeTag() {
        const f = this.figure;
        if (!this.course || !f) { this.tag.style.display = 'none'; return; }
        const camera = cameraEntity.camera!;
        const p = f.position;
        const head = new pc.Vec3(p.x, p.y + 2.3, p.z);
        const toward = head.clone().sub(cameraEntity.getPosition());
        const distance = toward.length();
        if (toward.dot(cameraEntity.forward) <= 0 || distance > 400) { this.tag.style.display = 'none'; return; }
        const screen = camera.worldToScreen(head);
        this.tag.style.display = 'block';
        this.tag.style.transform = `translate(${screen.x}px, ${screen.y}px) translate(-50%, -100%)`;
        this.tag.style.opacity = String(Math.max(0.35, Math.min(1, 1.4 - distance / 250)));
    }
}

// ---------- YOUR GHOST ----------

const GHOST_RATE = 10;              // samples a second
const GHOST_KEY = 'alpine.ghost.v1.';
const VALUES = 5;                   // x, y, z, heading, lean

export class GhostRecorder {
    private samples: number[] = [];
    private next = 0;

    reset() {
        this.samples = [];
        this.next = 0;
    }

    // Every frame of the run: `t` seconds since GO
    add(t: number, x: number, y: number, z: number, heading: number, lean: number) {
        if (t < this.next) return;
        this.next = this.samples.length / VALUES / GHOST_RATE + 1 / GHOST_RATE;
        this.samples.push(x, y, z, heading, lean);
    }

    // This run's samples (for a challenge link)
    get recorded(): Float32Array {
        return new Float32Array(this.samples);
    }

    // Kept if it's your best on this course
    saveIfBest(raceId: string, time: number): boolean {
        const old = loadGhost(raceId);
        if (old && old.time <= time) return false;
        const data = new Float32Array(this.samples);
        let text = '';
        const bytes = new Uint8Array(data.buffer);
        for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
        try {
            localStorage.setItem(GHOST_KEY + raceId, JSON.stringify({ time, when: new Date().toISOString().slice(0, 10), data: btoa(text) }));
        } catch {
            return false;           // (storage full: no ghost this time)
        }
        return true;
    }
}

export interface GhostRun { time: number; when: string; samples: Float32Array }

export function loadGhost(raceId: string): GhostRun | null {
    try {
        const text = localStorage.getItem(GHOST_KEY + raceId);
        if (!text) return null;
        const saved = JSON.parse(text) as { time: number; when: string; data: string };
        const raw = atob(saved.data);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        return { time: saved.time, when: saved.when, samples: new Float32Array(bytes.buffer) };
    } catch {
        return null;
    }
}

export class Ghost {
    private readonly ground: ResortGround;
    private readonly figure: Figure;
    private run: GhostRun | null = null;

    constructor(ground: ResortGround) {
        this.ground = ground;
        // see-through, pale blue, glowing a little: a ghost
        const material = new pc.StandardMaterial();
        material.diffuseVertexColor = true;
        material.diffuse = new pc.Color(0.55, 0.75, 1);
        material.emissive = new pc.Color(0.25, 0.45, 0.8);
        material.opacity = 0.38;
        material.blendType = pc.BLEND_NORMAL;
        material.depthWrite = false;
        material.useMetalness = true;
        material.metalness = 0;
        material.update();
        this.figure = new Figure({ jacket: [235, 240, 255], pants: [200, 210, 235], helmet: [235, 240, 255], skis: [200, 220, 255], poles: true, cut: 'race' }, material);
    }

    // Your best run on this course (false: you haven't got one yet)
    start(raceId: string): boolean {
        this.run = loadGhost(raceId);
        this.figure.show(!!this.run);
        return !!this.run;
    }

    // Someone else's run (a friend's, from a challenge link)
    startWith(run: GhostRun) {
        this.run = run;
        this.figure.show(true);
    }

    stop() {
        this.run = null;
        this.figure.show(false);
    }

    get time(): number {
        return this.run?.time ?? 0;
    }

    update(t: number, dt: number) {
        const run = this.run;
        if (!run) return;
        const s = run.samples, count = s.length / VALUES;
        if (count < 2) return;
        const f = Math.max(0, t) * GHOST_RATE;
        const i = Math.min(count - 2, Math.floor(f)), u = Math.min(1, f - i);
        const a = i * VALUES, b = a + VALUES;
        const lerp = (k: number) => s[a + k] + (s[b + k] - s[a + k]) * u;
        const dh = ((s[b + 3] - s[a + 3]) % 360 + 540) % 360 - 180;
        const x = lerp(0), z = lerp(2);
        this.figure.place(this.ground, x, z, s[a + 3] + dh * u, lerp(4), dt, 0, lerp(1) + this.ground.drawnLift(x, z));
    }
}

// ---------- HELPERS ----------

// The first index whose value is >= v (values rising)
function upper(values: number[], v: number): number {
    let lo = 0, hi = values.length - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (values[mid] < v) lo = mid + 1; else hi = mid;
    }
    return lo;
}

function pointOn(line: Point[], along: number[], d: number) {
    const i = Math.max(1, Math.min(line.length - 1, upper(along, d)));
    const [ax, az] = line[i - 1], [bx, bz] = line[i];
    const l = Math.hypot(bx - ax, bz - az) || 1;
    const t = Math.max(0, Math.min(1, (d - along[i - 1]) / l));
    const dx = (bx - ax) / l, dz = (bz - az) / l;
    return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dx, dz, rx: -dz, rz: dx };
}
