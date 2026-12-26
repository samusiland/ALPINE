import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { showTrick } from '../hud';
import { setIndoorView } from '../camera';
import { earn, career, formatChf } from '../career';
import { weatherAt } from '../weatherCycle';
import { findTreeCollision } from '../world/obstacles';
import { noSnowAt } from '../world/ground';
import { limb, type Person } from './resortSkiers.ts';
import { crossedSkis } from './skiPatrol.ts';
import { ROTOR_RADIUS } from './helicopter.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// RESCUE FLIGHTS WITH THE WINCH
// As the mountain rescue really does it: a skier is hurt on a slope far
// too steep to land on, so the helicopter hovers above them and the
// rescuer goes down on the winch cable.
//   1. THE CALL      the radio gives you where: an injured skier off the
//                    pistes (a red pin). Fly there (G: the autopilot
//                    takes you to the hover above them)
//   2. LOWERING      hold a steady hover over them, 12-70 m up. The hoist
//                    operator talks you in ("FORWARD 4 · RIGHT 2 ·
//                    STEADY"); the cable only pays out while you hold
//                    it steady. Gusts push you about (more in a storm);
//                    Q E slide sideways
//   3. ON THE GROUND a short scene, close up: the rescuer kneels by the
//                    patient, packs them into the rescue bag and hooks
//                    it on (the helicopter holds its hover by itself)
//   4. HOIST UP      both winched up together, swinging on the cable
//   5. TO THE BASE   fly them to the heliport and land: paid for how
//                    fast and how gently it went
// --------------------------------------------------

type Phase = 'toSite' | 'lower' | 'cutscene' | 'hoist' | 'toBase';

const SITE_NEAR = 1500, SITE_FAR = 5000;      // metres from you to the call
const SITE_LOW = 2300, SITE_HIGH = 3600;      // metres above sea level
const STEEP_MIN = 0.45, STEEP_MAX = 0.95;     // the slope there (rise per metre): too steep to land
const HOVER_LOW = 12, HOVER_HIGH = 70;        // metres from the hoist down to the snow
const WINDOW = 5;                             // metres off the spot to lower
const STEADY_SPEED = 2.5;                     // m/s at most to lower
const PAY_OUT = 3.5;                          // m/s the cable goes down
const REEL_IN = 3.2;                          // m/s it comes up
const CABLE_MAX = 90;                         // metres of cable (as on a real hoist)
const CUT_TIME = 9;                           // seconds of the scene on the ground
const MAX_SWING = 32;                         // degrees the cable can swing from straight down
const BAG_AHEAD = 0.5;                        // metres the bag hangs in front of the rescuer
const BAG_BELOW = 1.25;                       // ...and below the hook
// the bag's corners, where its slings are sewn on (in its own frame)
const BAG_CORNERS: Vec3Tuple[] = [[-0.27, 0.24, -0.8], [0.27, 0.24, -0.8], [-0.27, 0.24, 0.8], [0.27, 0.24, 0.8]];
const HANG = 1.95;                            // metres from the hook down to the rescuer's boots
const GRAVITY = 9.81;
const AT_BASE = 35;                           // metres from the pad: landed at the base
const PIN_ABOVE = 30;                         // the autopilot's hover: this high above the patient

// The hoist: on the right side of the cabin, on its arm over the door
// (in the helicopter's own frame: +x is its left, +z its nose)
const HOIST_LOCAL: Vec3Tuple = [-1.55, 2.55, 0.55];

export interface RescueFlight {
    position: pc.Vec3;              // the helicopter
    velocity: pc.Vec3;
    heading: number;                // degrees
    landed: boolean;
    pad: { x: number; z: number; y: number };
}

export class HeliRescue {
    private readonly ground: ResortGround;
    private readonly body: pc.Entity;               // the helicopter's tilting body (the hoist arm hangs on it)
    private readonly arm: pc.Entity;
    private readonly hoistPoint: pc.Entity;
    private readonly cable: pc.Entity;
    private readonly hook: pc.Entity;
    private readonly rescuer: pc.Entity;
    private readonly bag: pc.Entity;
    private makeCasualty: (() => Person) | null = null;
    private places: { name: string; x: number; z: number }[] = [];

    phase: Phase | null = null;
    site = { x: 0, z: 0, y: 0, heading: 0 };
    private where = '';
    private casualty: Person | null = null;
    private skis: pc.Entity | null = null;
    private clock = 0;                  // seconds since the call
    private timer = 0;                  // the phase's own clock
    private length = 3;                 // metres of cable out
    private readonly load = new pc.Vec3();          // the hook
    private readonly loadVelocity = new pc.Vec3();
    private bumps = 0;
    private out = false;                // the rescuer out of the door, on the cable
    private readonly kneeling: pc.Entity;
    private readonly emptyBag: pc.Entity;
    private readonly slings: pc.Entity[];
    // the wind: gusts that come and go, slowly turning
    private gustAngle = Math.random() * Math.PI * 2;
    private gustTime = Math.random() * 100;
    private readonly gust = new pc.Vec3();
    private readonly radar: HTMLDivElement;
    private readonly dot: HTMLDivElement;
    private readonly label: HTMLDivElement;
    // the camera on the winch: out to the side, looking down past the door
    private doorView = 0;
    private viewTime = 0;
    private readonly doorPosition = new pc.Vec3();
    private readonly doorTarget = new pc.Vec3();

    constructor(ground: ResortGround, body: pc.Entity) {
        this.ground = ground;
        this.body = body;
        this.arm = entity('Hoist arm', buildArm());
        body.addChild(this.arm);
        this.arm.enabled = false;
        this.hoistPoint = new pc.Entity('Hoist point');
        this.hoistPoint.setLocalPosition(...HOIST_LOCAL);
        body.addChild(this.hoistPoint);
        const cable = new MeshBuilder();
        cable.addBeam([0, 0, 0], [0, -1, 0], 0.012, [40, 42, 46], 6);
        this.cable = entity('Hoist cable', cable);
        this.hook = entity('Hoist hook', buildHook());
        this.rescuer = entity('Rescuer', buildRescuer('hang'));
        this.kneeling = entity('Rescuer kneeling', buildRescuer('kneel'));
        this.bag = entity('Rescue bag', buildBag(true));
        this.emptyBag = entity('Rescue bag (empty)', buildBag(false));
        const sling = new MeshBuilder();
        sling.addBeam([0, 0, 0], [0, -1, 0], 0.01, [36, 36, 38], 4);
        this.slings = [0, 1, 2, 3].map(k => entity(`Rescue bag sling ${k}`, sling));
        for (const e of [this.cable, this.hook, this.rescuer, this.kneeling, this.bag, this.emptyBag, ...this.slings]) { app.root.addChild(e); e.enabled = false; }

        this.radar = document.createElement('div');
        this.radar.className = 'hoist-radar';
        this.radar.innerHTML = '<div class="hoist-ring"></div><div class="hoist-heli"></div><div class="hoist-dot"></div><div class="hoist-label"></div>';
        this.dot = this.radar.querySelector('.hoist-dot')!;
        this.label = this.radar.querySelector('.hoist-label')!;
        document.querySelector('#hud')?.appendChild(this.radar);
    }

    // The injured skier (one of the resort's skier figures), and the
    // named places for saying where the call is
    setHelpers(makeCasualty: () => Person, places: { name: string; x: number; z: number }[]) {
        this.makeCasualty = makeCasualty;
        this.places = places;
    }

    get active(): boolean {
        return this.phase !== null;
    }

    // Where to fly now (the pin and the map): the patient, or the base
    target(pad: { x: number; z: number; y: number }): { x: number; z: number; y: number } | null {
        if (!this.phase) return null;
        if (this.phase === 'toBase') return pad;
        return { x: this.site.x, z: this.site.z, y: this.site.y };
    }

    // Where the autopilot goes: the hover above the patient, or the pad
    autoTarget(pad: { x: number; z: number; y: number }): { x: number; z: number; y: number; hover: boolean } | null {
        if (!this.phase) return null;
        if (this.phase === 'toBase') return { ...pad, hover: false };
        // (the hoist right over them: the cabin a little to the left)
        const top = this.highestAround(this.site.x, this.site.z, ROTOR_RADIUS + 4);
        return { x: this.site.x, z: this.site.z, y: Math.max(this.site.y + PIN_ABOVE, top + 12), hover: true };
    }

    // ---------- THE CALL ----------

    // A call from near (x, z): somewhere steep, snowy and clear of trees,
    // off the pistes. '' if it's on, else why not
    start(x: number, z: number): string {
        const site = this.findSite(x, z);
        if (!site) return 'No call right now. Try again from somewhere else.';
        this.site = site;
        this.where = this.describe(site);
        this.phase = 'toSite';
        this.clock = 0;
        this.timer = 0;
        this.bumps = 0;
        this.length = 3;
        this.out = false;
        this.arm.enabled = true;
        // the injured skier, lying in the snow, their skis crossed above them
        if (this.makeCasualty) {
            const p = this.makeCasualty();
            p.snap(site.x, site.z, site.heading + 70);
            p.knock(0, 0);
            p.down = 1e9;
            p.root.enabled = true;
            p.place(this.ground, 0);
            this.casualty = p;
        }
        const h = site.heading * Math.PI / 180;
        this.skis = crossedSkis(this.ground, site.x - Math.sin(h) * 2.2, site.z - Math.cos(h) * 2.2, site.heading + 180);
        showTrick(`RESCUE CALL · INJURED SKIER ${this.where}`, 5);
        this.viewTime = performance.now();
        setIndoorView((position, target) => this.view(position, target));
        return '';
    }

    private findSite(x: number, z: number) {
        const g = this.ground, t = g.resort.terrain;
        for (let tries = 0; tries < 900; tries++) {
            const a = Math.random() * Math.PI * 2, d = SITE_NEAR + Math.random() * (SITE_FAR - SITE_NEAR);
            const sx = x + Math.cos(a) * d, sz = z + Math.sin(a) * d;
            if (sx < t.minX + 600 || sz < t.minZ + 600 || sx > t.minX + t.columns * t.spacing - 600 || sz > t.minZ + t.rows * t.spacing - 600) continue;
            const y = g.surfaceHeight(sx, sz);
            if (y < SITE_LOW || y > SITE_HIGH) continue;
            const slope = Math.hypot(g.surfaceHeight(sx + 4, sz) - g.surfaceHeight(sx - 4, sz), g.surfaceHeight(sx, sz + 4) - g.surfaceHeight(sx, sz - 4)) / 8;
            if (slope < STEEP_MIN || slope > STEEP_MAX) continue;
            if (g.rockAt(sx, sz) > 0.25 || noSnowAt(sx, sz)) continue;
            let piste = false;
            for (const [ox, oz] of [[0, 0], [40, 0], [-40, 0], [0, 40], [0, -40]]) if (g.pisteHit(sx + ox, sz + oz)) piste = true;
            if (piste) continue;
            if (findTreeCollision(sx, sz, 25)) continue;
            // (room to hover: no cliff right above them)
            if (this.highestAround(sx, sz, ROTOR_RADIUS + 4) > y + 18) continue;
            return { x: sx, z: sz, y, heading: g.downhillHeading(sx, sz) };
        }
        return null;
    }

    private highestAround(x: number, z: number, r: number): number {
        let top = this.ground.surfaceHeight(x, z);
        for (let k = 0; k < 10; k++) {
            const a = k / 10 * Math.PI * 2;
            top = Math.max(top, this.ground.surfaceHeight(x + Math.cos(a) * r, z + Math.sin(a) * r));
        }
        return top;
    }

    // e.g. "1.4 KM NORTH-EAST OF GANDEGG · 2,950 M"
    private describe(site: { x: number; z: number; y: number }): string {
        let best: { name: string; x: number; z: number } | null = null, near = Infinity;
        for (const p of this.places) {
            const d = Math.hypot(p.x - site.x, p.z - site.z);
            if (d < near) { near = d; best = p; }
        }
        const height = `${Math.round(site.y).toLocaleString('en-US')} M`;
        if (!best || near > 6000) return `· ${height}`;
        // (x east, z south)
        const angle = Math.atan2(site.x - best.x, -(site.z - best.z)) * 180 / Math.PI;
        const names = ['NORTH', 'NORTH-EAST', 'EAST', 'SOUTH-EAST', 'SOUTH', 'SOUTH-WEST', 'WEST', 'NORTH-WEST'];
        const way = names[Math.round(((angle % 360) + 360) % 360 / 45) % 8];
        return near < 300 ? `NEAR ${best.name.toUpperCase()} · ${height}` : `${(near / 1000).toFixed(1)} KM ${way} OF ${best.name.toUpperCase()} · ${height}`;
    }

    // ---------- FLYING IT ----------

    // The wind on the helicopter (m/s² to add to its speed): gusts that
    // build and die away, stronger in snow and a storm
    wind(dt: number): pc.Vec3 {
        this.gustTime += dt;
        this.gustAngle += (Math.sin(this.gustTime * 0.13) * 0.25) * dt;
        const w = weatherAt();
        const base = w === 'blizzard' ? 2.6 : w === 'snowing' ? 1.8 : w === 'cloudy' ? 1.2 : 0.8;
        const t = this.gustTime;
        const strength = base * (0.35 + 0.65 * Math.max(0, Math.sin(t * 0.41) * 0.6 + Math.sin(t * 1.07 + 1.3) * 0.4 + 0.25));
        // (a little shake across it too)
        const across = Math.sin(t * 2.3) * 0.25 * base;
        const c = Math.cos(this.gustAngle), s = Math.sin(this.gustAngle);
        return this.gust.set(c * strength - s * across, 0, s * strength + c * across);
    }

    // Close in for the winch: the helicopter holds still unless you fly it
    get hovering(): boolean {
        return this.phase === 'lower' || this.phase === 'cutscene' || this.phase === 'hoist';
    }

    // The scene on the ground: the helicopter holds its hover by itself
    get frozen(): boolean {
        return this.phase === 'cutscene';
    }

    // Near enough the patient that the pin would be in the way
    get close(): boolean {
        if (!this.hovering) return false;
        const p = this.hoistPoint.getPosition();
        return Math.hypot(p.x - this.site.x, p.z - this.site.z) < 150;
    }

    // The winch camera: only once the rescuer is on the cable (or the
    // scene on the ground), never while you're still flying in
    private get winchView(): boolean {
        return this.phase === 'cutscene' || this.phase === 'hoist' || (this.phase === 'lower' && this.out);
    }

    // Every frame while you fly it. Gives the line of text to show
    // (the hoist operator's calls), and whether it's all done.
    update(dt: number, f: RescueFlight): { hint: string; done: boolean; aboard: boolean } {
        this.clock += dt;
        const hoist = this.hoistPoint.getPosition();
        const speed = Math.hypot(f.velocity.x, f.velocity.z);
        const dx = this.site.x - hoist.x, dz = this.site.z - hoist.z;
        const off = Math.hypot(dx, dz);
        const above = hoist.y - this.site.y;
        // the hoist operator's calls: where the patient is from the hoist
        const h = f.heading * Math.PI / 180;
        const ahead = dx * Math.sin(h) + dz * Math.cos(h);
        const right = -dx * Math.cos(h) + dz * Math.sin(h);
        const steadyHere = off < WINDOW && speed < STEADY_SPEED && above > HOVER_LOW && above < HOVER_HIGH && !f.landed;
        const calls = (): string => {
            if (off > 40) return `FLY BACK OVER THE PATIENT · ${Math.round(off)} M`;
            const parts: string[] = [];
            if (Math.abs(ahead) >= 1.5) parts.push(`${ahead > 0 ? 'FORWARD' : 'BACK'} ${Math.round(Math.abs(ahead))}`);
            if (Math.abs(right) >= 1.5) parts.push(`${right > 0 ? 'RIGHT' : 'LEFT'} ${Math.round(Math.abs(right))}`);
            if (above > HOVER_HIGH) parts.push(`DOWN ${Math.round(above - HOVER_HIGH + 5)}`);
            if (above < HOVER_LOW) parts.push(`UP ${Math.round(HOVER_LOW - above + 3)}`);
            if (speed >= STEADY_SPEED && !parts.length) parts.push('TOO FAST, HOLD IT');
            return parts.length ? parts.join(' · ') : 'STEADY… STEADY';
        };
        this.updateRadar(ahead, right, steadyHere, this.hovering, off);
        let hint = '';

        switch (this.phase) {
            case 'toSite': {
                const far = Math.hypot(this.site.x - f.position.x, this.site.z - f.position.z);
                const bearing = Math.atan2(this.site.x - f.position.x, this.site.z - f.position.z) * 180 / Math.PI;
                const turn = ((bearing - f.heading) % 360 + 540) % 360 - 180;
                const way = Math.abs(turn) < 12 ? 'STRAIGHT AHEAD' : Math.abs(turn) > 150 ? 'BEHIND YOU' : `${Math.round(Math.abs(turn))}° ${turn > 0 ? 'LEFT' : 'RIGHT'}`;
                hint = `RESCUE · INJURED SKIER ${this.where} · ${(far / 1000).toFixed(1)} KM · ${way} · G: AUTOPILOT`;
                if (far < 160 && f.position.y - this.site.y < 220) {
                    this.phase = 'lower';
                    this.out = false;
                    showTrick('HOIST OPERATOR: HOVER OVER THE PATIENT · I\'LL TALK YOU IN', 3.5);
                }
                break;
            }
            case 'lower': {
                // (flown right away: back to flying there, the pin again)
                if (off > 400) {
                    this.phase = 'toSite';
                    this.out = false;
                    this.hide();
                    showTrick('HOIST OPERATOR: WE\'VE LEFT THE PATIENT BEHIND! FLY BACK', 3);
                    break;
                }
                // the rescuer waits in the door until you first hold it
                // steady, then goes down on the cable while you keep it so
                if (!this.out) {
                    hint = `HOIST OPERATOR: ${calls()}${off > 40 ? '' : ' · HOLD IT STEADY OVER THE PATIENT AND THE RESCUER GOES OUT'}`;
                    if (steadyHere) {
                        this.out = true;
                        this.length = 1.5;
                        this.hangFrom(hoist);
                        showTrick('RESCUER OUT OF THE DOOR · GOING DOWN', 2);
                    }
                    break;
                }
                if (steadyHere) this.length = Math.min(CABLE_MAX, this.length + PAY_OUT * dt);
                const ground = this.swing(dt, hoist, HANG);
                const feet = Math.hypot(this.load.x - this.site.x, this.load.z - this.site.z);
                if (ground) {
                    if (feet < 8) {
                        this.phase = 'cutscene';
                        this.timer = 0;
                        f.velocity.set(0, 0, 0);
                    } else {
                        // (down in the wrong place: back up a bit and try again)
                        this.length = Math.max(2, this.length - 4);
                        showTrick('HOIST OPERATOR: NOT THERE! UP A BIT…', 2);
                    }
                }
                hint = `HOIST OPERATOR: ${calls()} · CABLE ${Math.round(this.length)} M${steadyHere ? ' · RESCUER GOING DOWN' : ''}`;
                break;
            }
            case 'cutscene': {
                this.timer += dt;
                hint = this.scene(hoist);
                if (this.timer >= CUT_TIME) {
                    this.phase = 'hoist';
                    this.kneeling.enabled = false;
                    // (both of them on the hook now: from where they stand)
                    const stand = this.standSpot();
                    this.load.set(stand.x, stand.y + HANG, stand.z);
                    this.loadVelocity.set(0, 0, 0);
                    this.length = Math.max(2, this.load.distance(hoist));
                    showTrick('HOOKED ON · TAKING THEM UP · KEEP IT STEADY', 3);
                }
                break;
            }
            case 'hoist': {
                // winched up: the cable stops if you fly about with them on it
                const calm = off < WINDOW * 2 && speed < STEADY_SPEED * 1.6;
                if (calm) this.length = Math.max(1.2, this.length - REEL_IN * dt);
                this.swing(dt, hoist, HANG);
                hint = `HOIST OPERATOR: ${calm ? 'COMING UP…' : 'TOO MUCH MOVEMENT, HOLD IT!'} · ${Math.round(this.length)} M TO GO`;
                if (this.length <= 1.25) {
                    this.phase = 'toBase';
                    this.hide();
                    this.arm.enabled = true;
                    showTrick('BOTH ON BOARD · DOOR CLOSED · FLY TO THE HELIPORT', 4);
                }
                break;
            }
            case 'toBase': {
                const far = Math.hypot(f.pad.x - f.position.x, f.pad.z - f.position.z);
                hint = `PATIENT ON BOARD · FLY TO THE HELIPORT · ${(far / 1000).toFixed(1)} KM · LAND ON THE PAD · G: AUTOPILOT`;
                if (far < AT_BASE && f.landed && speed < 3) {
                    this.finish();
                    return { hint: '', done: true, aboard: false };
                }
                break;
            }
        }
        this.casualty?.place(this.ground, dt);
        this.drawCable(hoist);
        return { hint, done: false, aboard: this.phase === 'toBase' };
    }

    // ---------- THE CABLE ----------

    // Starts the hook hanging right under the hoist
    private hangFrom(hoist: pc.Vec3) {
        this.load.set(hoist.x, hoist.y - this.length, hoist.z);
        this.loadVelocity.set(0, 0, 0);
    }

    // The load on the end of the cable: a pendulum on the hoist (it swings
    // when the helicopter moves), stopped by the snow. `hang`: metres from
    // the hook down to the bottom of what hangs on it. True on the ground.
    private swing(dt: number, hoist: pc.Vec3, hang: number): boolean {
        const p = this.load, v = this.loadVelocity;
        v.y -= GRAVITY * dt;
        // (air: it settles down)
        v.mulScalar(Math.exp(-0.8 * dt));
        p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
        // the cable: never further than its length from the hoist
        const dx = p.x - hoist.x, dy = p.y - hoist.y, dz = p.z - hoist.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        if (d > this.length) {
            const k = this.length / d;
            p.set(hoist.x + dx * k, hoist.y + dy * k, hoist.z + dz * k);
            const nx = dx / d, ny = dy / d, nz = dz / d;
            const out = v.x * nx + v.y * ny + v.z * nz;
            if (out > 0) { v.x -= out * nx; v.y -= out * ny; v.z -= out * nz; }
        }
        // (no further out than a real swing: always well below the rotor)
        {
            const ex = p.x - hoist.x, ez = p.z - hoist.z, across = Math.hypot(ex, ez);
            const depth = hoist.y - p.y, reach = Math.hypot(across, depth);
            const most = Math.sin(MAX_SWING * Math.PI / 180) * reach;
            if (across > most || depth < 0) {
                const a = Math.min(across, most) / (across || 1);
                p.x = hoist.x + ex * a; p.z = hoist.z + ez * a;
                p.y = hoist.y - Math.sqrt(Math.max(0, reach * reach - Math.min(across, most) ** 2));
                // (losing the speed that took it out there)
                const ux = ex / (across || 1), uz = ez / (across || 1);
                const outward = v.x * ux + v.z * uz;
                if (outward > 0) { v.x -= outward * ux; v.z -= outward * uz; }
                if (v.y > 0) v.y = 0;
            }
        }
        // the snow
        const floor = this.ground.surfaceHeight(p.x, p.z) + hang;
        let down = false;
        if (p.y <= floor) {
            // (swung into the slope with someone on it: a bump)
            const hit = Math.hypot(v.x, v.y, v.z);
            if (hit > 4 && hang > 1 && (this.phase === 'hoist' || this.phase === 'lower')) {
                this.bumps++;
                showTrick('OUCH! THEY HIT THE SLOPE · STEADY!', 2);
            }
            p.y = floor;
            v.set(v.x * 0.3, 0, v.z * 0.3);
            down = true;
        }
        // what hangs on it: the rescuer, and the bag in front of them on
        // its slings (empty going down, the patient in it coming up)
        const yaw = this.body.getEulerAngles().y;
        if (this.phase === 'lower' || this.phase === 'hoist') {
            const spin = yaw + 90 + Math.sin(this.clock * 0.4) * 25;
            this.rescuer.enabled = true;
            this.rescuer.setPosition(p.x, p.y - HANG, p.z);
            this.rescuer.setEulerAngles(0, spin, 0);
            const bag = this.phase === 'hoist' ? this.bag : this.emptyBag;
            (this.phase === 'hoist' ? this.emptyBag : this.bag).enabled = false;
            const r = spin * Math.PI / 180;
            bag.enabled = true;
            bag.setPosition(p.x + Math.sin(r) * BAG_AHEAD, p.y - BAG_BELOW, p.z + Math.cos(r) * BAG_AHEAD);
            bag.setEulerAngles(0, spin + 90, 0);
            this.hangSlings(bag, p);
        }
        this.hook.enabled = true;
        this.hook.setPosition(p);
        this.hook.setEulerAngles(0, yaw, 0);
        return down;
    }

    // ---------- THE SCENE ON THE GROUND ----------
    // Close up, the camera slowly going round them: the rescuer unclips
    // and kneels by the patient, checks them, packs them into the rescue
    // bag and straps it up, stands, and the hook comes down to hook on.
    private scene(hoist: pc.Vec3): string {
        const t = this.timer, g = this.ground;
        const h = this.site.heading * Math.PI / 180;
        const dx = Math.sin(h), dz = Math.cos(h);          // downhill
        // the rescuer on the patient's uphill side, facing down at them:
        // kneeling close, standing a little back (the bag then right in
        // front of them, as it hangs on the hook)
        const kneel = t > 0.8 && t < 6.2;
        const back = kneel ? 0.78 : BAG_AHEAD;
        const rx = this.site.x - dx * back, rz = this.site.z - dz * back;
        this.kneeling.enabled = kneel;
        this.rescuer.enabled = !kneel;
        const who = kneel ? this.kneeling : this.rescuer;
        who.setPosition(rx, g.surfaceHeight(rx, rz), rz);
        who.setEulerAngles(0, this.site.heading, 0);
        // the bag: brought down empty, laid out just below the patient;
        // halfway through they're in it, strapped up
        const packed = t > 3.6;
        if (this.casualty) this.casualty.root.enabled = !packed;
        if (packed && this.skis) { this.skis.destroy(); this.skis = null; }
        this.bag.enabled = packed;
        this.emptyBag.enabled = !packed;
        const bag = packed ? this.bag : this.emptyBag;
        const bx = packed ? this.site.x : this.site.x + dx * 0.75, bz = packed ? this.site.z : this.site.z + dz * 0.75;
        // (lying across the slope, tilted with it)
        const steep = Math.atan((g.surfaceHeight(bx - dx * 1.5, bz - dz * 1.5) - g.surfaceHeight(bx + dx * 1.5, bz + dz * 1.5)) / 3) * 180 / Math.PI;
        bag.setPosition(bx, g.surfaceHeight(bx, bz) + 0.03, bz);
        bag.setEulerAngles(0, this.site.heading + 90, 0);
        bag.rotateLocal(0, 0, steep);
        // the hook: unclipped and up out of the way, then down to them
        const down = Math.min(1, Math.max(0, (t - 6.2) / 2));
        const e = down * down * (3 - 2 * down);
        this.hook.enabled = t < 1 || t > 6.2;
        const top = new pc.Vec3(hoist.x, hoist.y - 3, hoist.z);
        if (t < 1) this.load.lerp(this.load, top, Math.min(1, t));
        else this.load.lerp(top, new pc.Vec3(rx, g.surfaceHeight(rx, rz) + HANG, rz), e);
        this.hook.setPosition(this.load);
        // (the slings clipped into the hook once it's down)
        if (t > 7.6) this.hangSlings(bag, this.load);
        else for (const sl of this.slings) sl.enabled = false;
        return t < 3.6 ? 'THE RESCUER IS LOOKING AFTER THE PATIENT…'
            : t < 6.2 ? 'INTO THE RESCUE BAG · STRAPPED IN…'
            : 'HOOK DOWN · HOOKING ON…';
    }

    // Where the rescuer stands to hook on (and starts up the cable from)
    standSpot(): pc.Vec3 {
        const h = this.site.heading * Math.PI / 180;
        const x = this.site.x - Math.sin(h) * BAG_AHEAD, z = this.site.z - Math.cos(h) * BAG_AHEAD;
        return new pc.Vec3(x, this.ground.surfaceHeight(x, z), z);
    }

    // The four slings from the bag's corners straight up to the hook
    private hangSlings(bag: pc.Entity, hook: pc.Vec3) {
        const m = bag.getWorldTransform();
        const corner = new pc.Vec3();
        BAG_CORNERS.forEach((c, k) => {
            m.transformPoint(new pc.Vec3(c[0], c[1], c[2]), corner);
            this.slings[k].enabled = true;
            beamBetween(this.slings[k], hook, corner);
        });
    }

    private drawCable(hoist: pc.Vec3) {
        const show = this.hook.enabled;
        this.cable.enabled = show;
        if (show) beamBetween(this.cable, hoist, this.load);
    }

    private updateRadar(ahead: number, right: number, steady: boolean, show: boolean, off: number) {
        this.radar.classList.toggle('show', show && this.phase !== 'cutscene' && off < 40);
        if (!show) return;
        // (10 m to the ring's edge)
        const k = Math.min(1, Math.hypot(ahead, right) / 10) / (Math.hypot(ahead, right) / 10 || 1);
        this.dot.style.transform = `translate(${right * k * 4.5}px, ${-ahead * k * 4.5}px)`;
        this.radar.classList.toggle('steady', steady);
        this.label.textContent = steady ? 'STEADY' : 'PATIENT';
    }

    // While on the winch the camera moves out beside the helicopter, on
    // the hoist's side, looking down the cable at the patient (as on the
    // rescue crews' own films); smoothly back behind it afterwards
    private view(position: pc.Vec3, target: pc.Vec3): boolean {
        const now = performance.now();
        const dt = Math.min(0.1, (now - this.viewTime) / 1000);
        this.viewTime = now;
        const want = this.winchView ? 1 : 0;
        this.doorView += Math.sign(want - this.doorView) * Math.min(Math.abs(want - this.doorView), dt / 1.5);
        if (this.doorView <= 0) return false;
        const hoist = this.hoistPoint.getPosition();
        // (the nose: the body faces -forward; and its right side)
        const fwd = this.body.forward;
        const fx = -fwd.x, fz = -fwd.z, fl = Math.hypot(fx, fz) || 1;
        const ax = fx / fl, az = fz / fl;
        const rx = -az, rz = ax;
        // (following what hangs on the cable: the rescuer going down, the
        // two of them coming up; on the ground, the patient)
        const g = this.ground.surfaceHeight(this.site.x, this.site.z);
        if (this.phase === 'cutscene') {
            // (the scene: close, low, slowly going round them)
            const a = (this.site.heading + 50 + this.timer * 7) * Math.PI / 180;
            const cx = this.site.x + Math.sin(a) * 6.5, cz = this.site.z + Math.cos(a) * 6.5;
            position.set(cx, Math.max(g + 2.4, this.ground.surfaceHeight(cx, cz) + 1.6), cz);
            target.set(this.site.x, g + 0.5 + (this.timer > 6.2 ? (this.timer - 6.2) * 0.5 : 0), this.site.z);
            this.doorView = 1;
            return true;
        }
        const onCable = this.hook.enabled && this.out;
        const fx2 = onCable ? this.load.x : this.site.x, fz2 = onCable ? this.load.z : this.site.z;
        const fy = onCable ? this.load.y - HANG * 0.5 : g + 0.8;
        this.doorTarget.set(fx2, fy + (hoist.y - fy) * 0.12, fz2);
        this.doorPosition.set(fx2 + rx * 15 - ax * 6, fy + 6, fz2 + rz * 15 - az * 6);
        // (never into the slope)
        const floor = this.ground.surfaceHeight(this.doorPosition.x, this.doorPosition.z) + 2;
        if (this.doorPosition.y < floor) this.doorPosition.y = floor;
        const k = this.doorView * this.doorView * (3 - 2 * this.doorView);
        position.lerp(position, this.doorPosition, k);
        target.lerp(target, this.doorTarget, k);
        return true;
    }

    // ---------- THE END ----------

    private finish() {
        const minutes = this.clock / 60;
        // faster is better: full pay under 4 minutes, less after
        const pay = Math.round((500 + Math.max(0, 700 - Math.max(0, minutes - 4) * 90)) / 10) * 10;
        const stars = Math.max(1, 3 - this.bumps);
        const total = Math.round(pay * (0.6 + 0.2 * stars) / 10) * 10;
        const t = Math.floor(this.clock);
        earn(total, 25 + stars * 10, `RESCUE FLIGHT · ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} · ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}`);
        career.stats.heliRescues = (career.stats.heliRescues ?? 0) + 1;
        showTrick(`PATIENT HANDED OVER TO THE DOCTOR · ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)} · ${formatChf(total)}`, 5);
        this.stop();
    }

    // Called off (out of the helicopter, the map...): someone else takes over
    stop(message = '') {
        if (message) showTrick(message, 3.5);
        this.phase = null;
        this.doorView = 0;
        setIndoorView(null);
        this.hide();
        this.arm.enabled = false;
        this.casualty?.remove();
        this.casualty = null;
        this.skis?.destroy();
        this.skis = null;
        this.radar.classList.remove('show');
    }

    private hide() {
        for (const e of [this.cable, this.hook, this.rescuer, this.kneeling, this.bag, this.emptyBag, ...this.slings]) e.enabled = false;
    }
}

// ---------- WHAT IT LOOKS LIKE ----------

function entity(name: string, b: MeshBuilder): pc.Entity {
    const e = new pc.Entity(name);
    e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), vertexColorMaterial)], castShadows: true, receiveShadows: true });
    return e;
}

const RED: RGB = [196, 30, 34], BLACK: RGB = [32, 34, 38], REFLECT: RGB = [210, 214, 200];
const WHITE: RGB = [236, 238, 240], STEEL: RGB = [150, 154, 160], ORANGE: RGB = [228, 92, 24];
const SKIN: RGB = [224, 176, 142];

// The hoist on its arm over the right door: a short boom out from the
// roof, the winch drum at its end
function buildArm(): MeshBuilder {
    const m = new MeshBuilder();
    const [x, y, z] = HOIST_LOCAL;
    m.addBeam([-0.75, 2.35, z], [x + 0.05, y + 0.18, z], 0.06, STEEL, 8);
    m.addBeam([-0.8, 1.6, z], [x + 0.1, y + 0.1, z], 0.04, STEEL, 8);
    m.addRoundedBox([x, y + 0.14, z], [0.34, 0.24, 0.42], 0.4, [60, 64, 70]);
    m.addBeam([x, y + 0.14, z - 0.2], [x, y + 0.14, z - 0.26], 0.1, RED, 10);
    return m;
}

// The hook: a heavy hook under a round bumper weight
function buildHook(): MeshBuilder {
    const m = new MeshBuilder();
    m.addEllipsoid([0, 0.14, 0], [0.09, 0.12, 0.09], { sides: 10, stacks: 6, color: [230, 190, 30] });
    m.addBeam([0, 0, 0], [0, -0.14, 0], 0.025, STEEL, 6);
    m.addBeam([0, -0.14, 0], [0.06, -0.2, 0], 0.02, STEEL, 6);
    m.addBeam([0.06, -0.2, 0], [0.05, -0.12, 0], 0.02, STEEL, 6);
    return m;
}

// The rescuer: a red flight suit with black lower legs and shoulders,
// reflective bands, the harness over it, a medical pack on the back,
// mountain boots, gloves, a white helmet with the visor down.
//   hang   on the cable: the right hand up on it, the left on the strop
//          at the chest, legs a little bent and apart. Boots at 0, the
//          hook at HANG
//   kneel  on one knee by the patient (lying in front, +z), leaning
//          over them, both hands down to them
// Facing +z.
type Joint = Vec3Tuple;
function buildRescuer(pose: 'hang' | 'kneel'): MeshBuilder {
    const m = new MeshBuilder();
    const kneel = pose === 'kneel';
    const DARK_RED: RGB = [150, 22, 26], PACK: RGB = [58, 62, 68], GLOVE: RGB = [28, 28, 30], VISOR: RGB = [22, 24, 28];
    // where the joints are: [side] → ankle, toe, knee, hip
    const legs: { ankle: Joint; toe: Joint; knee: Joint; hip: Joint }[] = kneel ? [
        // left: the knee down in the snow, the boot behind, toe dug in
        { hip: [0.11, 0.6, -0.02], knee: [0.12, 0.09, 0.14], ankle: [0.12, 0.13, -0.3], toe: [0.12, 0.04, -0.5] },
        // right: the foot planted forward, the knee up
        { hip: [-0.11, 0.6, -0.02], knee: [-0.14, 0.56, 0.4], ankle: [-0.13, 0.12, 0.33], toe: [-0.13, 0.05, 0.53] }
    ] : [
        { hip: [0.11, 0.92, 0], knee: [0.14, 0.5, 0.1], ankle: [0.13, 0.13, 0.0], toe: [0.13, 0.03, 0.2] },
        { hip: [-0.11, 0.92, 0], knee: [-0.13, 0.52, 0.06], ankle: [-0.12, 0.13, -0.04], toe: [-0.12, 0.02, 0.16] }
    ];
    for (const L of legs) {
        // the boot: a stiff mountain boot, laced, a thick sole
        limb(m, L.ankle, L.toe, [0.062, 0.05], BLACK, 1.12, 10);
        m.addEllipsoid(L.ankle, [0.066, 0.07, 0.07], { sides: 10, stacks: 6, color: BLACK });
        limb(m, L.ankle, L.knee, [0.062, 0.058], BLACK, 1.06);
        limb(m, L.knee, L.hip, [0.066, 0.09], RED, 1.06);
        m.addEllipsoid(L.knee, [0.068, 0.07, 0.07], { sides: 10, stacks: 7, color: BLACK });
        // (a reflective band round the shin)
        const band: Joint = [L.ankle[0] * 0.5 + L.knee[0] * 0.5, L.ankle[1] * 0.45 + L.knee[1] * 0.55, L.ankle[2] * 0.45 + L.knee[2] * 0.55];
        m.addEllipsoid(band, [0.066, 0.024, 0.066], { sides: 10, stacks: 4, color: REFLECT });
        // the harness's leg loop at the top of the thigh
        const loop: Joint = [L.hip[0] * 0.85 + L.knee[0] * 0.15, L.hip[1] * 0.85 + L.knee[1] * 0.15, L.hip[2] * 0.85 + L.knee[2] * 0.15];
        m.addEllipsoid(loop, [0.096, 0.03, 0.096], { sides: 12, stacks: 4, color: [26, 26, 28] });
    }
    // the body: pelvis to shoulders, leaning over the patient when kneeling
    const pelvisY = kneel ? 0.62 : 0.95;
    const lean = kneel ? 0.62 : 0.03;              // forward (z) per metre up
    const at = (y: number): [number, number] => [pelvisY + y, (y) * lean];
    m.addEllipsoid([0, pelvisY, 0], [0.18, 0.11, 0.13], { sides: 14, stacks: 8, color: RED });
    m.addLoft([0, 0.15, 0.32, 0.45, 0.52, 0.57].map((y, k) => ({
        y: at(y)[0], z: at(y)[1],
        w: [0.18, 0.168, 0.19, 0.205, 0.19, 0.09][k], d: [0.135, 0.128, 0.132, 0.12, 0.1, 0.08][k]
    })), { sides: 20, steps: 3, color: (along, angle) => {
        if (along > 0.4 && along < 0.47) return REFLECT;
        if (along > 0.8 && Math.sin(angle) < 0.2) return BLACK;           // the black shoulders
        if (Math.abs(Math.cos(angle)) < 0.05 && Math.sin(angle) > 0) return DARK_RED;   // the zip
        return RED;
    } });
    // the harness: chest straps and the ring at the chest
    const chest: Joint = [0, at(0.3)[0], at(0.3)[1] + 0.135];
    for (const sd of [-1, 1]) {
        m.addBeam([0.1 * sd, pelvisY - 0.02, 0.13], [0.03 * sd, chest[1], chest[2]], 0.02, [26, 26, 28], 6);
        m.addBeam([0.03 * sd, chest[1], chest[2]], [0.13 * sd, at(0.53)[0], at(0.53)[1] + 0.05], 0.02, [26, 26, 28], 6);
    }
    m.addEllipsoid(chest, [0.035, 0.035, 0.02], { sides: 8, stacks: 5, color: STEEL });
    // the medical pack on the back
    const back: Joint = [0, at(0.3)[0], at(0.3)[1] - 0.2];
    m.addRoundedBox(back, [0.3, 0.4, 0.14], 0.5, PACK);
    m.addRoundedBox([back[0], back[1] + 0.06, back[2] - 0.075], [0.18, 0.04, 0.02], 0.4, REFLECT);
    m.addRoundedBox([back[0], back[1] - 0.06, back[2] - 0.075], [0.07, 0.07, 0.02], 0.3, WHITE);   // the white cross
    // neck, head, the white helmet and its visor
    const neck: Joint = [0, at(0.57)[0] + 0.03, at(0.57)[1] + 0.01];
    const head: Joint = kneel ? [0, neck[1] + 0.1, neck[2] + 0.1] : [0, neck[1] + 0.13, neck[2] + 0.01];
    m.addBeam(neck, [head[0], head[1] - 0.08, head[2] - 0.01], 0.05, SKIN, 10);
    m.addEllipsoid(head, [0.082, 0.104, 0.096], { sides: 14, stacks: 8, color: SKIN });
    m.addEllipsoid([0, head[1] - 0.07, head[2] + 0.05], [0.058, 0.045, 0.048], { sides: 10, stacks: 6, color: SKIN });
    m.addEllipsoid([0, head[1] + 0.035, head[2] - 0.008], [0.118, 0.115, 0.128], { sides: 18, stacks: 10, to: Math.PI * 0.6, color: WHITE });
    m.addRoundedBox([0, head[1] + 0.14, head[2] - 0.01], [0.05, 0.02, 0.14], 0.5, [210, 212, 214]);      // a ridge on top
    m.addSurface(1, 12, (r, c) => {
        const a = (-64 + 128 * c / 12) * Math.PI / 180;
        return [Math.sin(a) * 0.118, head[1] - 0.04 + r * 0.075, head[2] + Math.cos(a) * 0.124];
    }, { facing: [0, 0, 1], color: () => VISOR });
    // arms
    const shoulderY = at(0.5)[0], shoulderZ = at(0.5)[1];
    const arms: { elbow: Joint; hand: Joint }[] = kneel ? [
        { elbow: [0.26, shoulderY - 0.24, shoulderZ + 0.2], hand: [0.14, 0.34, shoulderZ + 0.38] },
        { elbow: [-0.26, shoulderY - 0.26, shoulderZ + 0.16], hand: [-0.16, 0.3, shoulderZ + 0.34] }
    ] : [
        { elbow: [0.24, shoulderY - 0.18, 0.14], hand: [0.04, chest[1] + 0.04, chest[2] + 0.05] },             // left on the strop
        { elbow: [-0.24, shoulderY + 0.22, 0.05], hand: [-0.03, HANG - 0.1, 0.02] }                             // right up on the cable
    ];
    arms.forEach((A, k) => {
        const sd = k === 0 ? 1 : -1;
        const shoulder: Joint = [0.2 * sd, shoulderY, shoulderZ];
        const wrist: Joint = [A.hand[0] + (A.elbow[0] - A.hand[0]) * 0.12, A.hand[1] + (A.elbow[1] - A.hand[1]) * 0.12, A.hand[2] + (A.elbow[2] - A.hand[2]) * 0.12];
        limb(m, shoulder, A.elbow, [0.058, 0.05], RED, 1.06);
        limb(m, A.elbow, wrist, [0.05, 0.042], RED, 1.03);
        m.addEllipsoid(shoulder, [0.064, 0.064, 0.064], { sides: 10, stacks: 7, color: BLACK });
        m.addEllipsoid(A.elbow, [0.05, 0.05, 0.05], { sides: 8, stacks: 6, color: RED });
        m.addEllipsoid(A.hand, [0.045, 0.055, 0.04], { sides: 10, stacks: 7, color: GLOVE });
    });
    // (on the cable: the strop from the chest ring up to the hook)
    if (!kneel) m.addBeam(chest, [0, HANG, 0], 0.018, ORANGE, 6);
    return m;
}

// The rescue bag on its stretcher (lying along z, the head end at +z):
// full, the patient strapped in, only their helmeted face showing; or
// empty, as the rescuer brings it down, flat and open
function buildBag(full: boolean): MeshBuilder {
    const m = new MeshBuilder();
    // (the stretcher's frame under it, and its rails)
    m.addRoundedBox([0, 0.03, 0], [0.6, 0.05, 1.96], 0.4, [70, 74, 80]);
    for (const sd of [-1, 1]) m.addBeam([0.29 * sd, 0.07, -0.95], [0.29 * sd, 0.07, 0.95], 0.018, STEEL, 6);
    if (full) {
        m.addRoundedBox([0, 0.15, 0], [0.54, 0.22, 1.86], 0.6, ORANGE);
        m.addRoundedBox([0, 0.25, -0.06], [0.4, 0.05, 1.4], 0.6, [204, 72, 22]);
        for (const u of [-0.55, -0.05, 0.42]) m.addRoundedBox([0, 0.265, u], [0.58, 0.025, 0.06], 0.4, BLACK);
        m.addEllipsoid([0, 0.22, 0.76], [0.13, 0.12, 0.14], { sides: 14, stacks: 8, color: [40, 90, 190] });
        m.addEllipsoid([0, 0.25, 0.85], [0.085, 0.06, 0.045], { sides: 10, stacks: 5, color: SKIN });
        m.addRoundedBox([0, 0.27, 0.875], [0.15, 0.035, 0.02], 0.5, [24, 26, 30]);
    } else {
        // (open, the sides folded down, straps hanging loose)
        m.addRoundedBox([0, 0.08, 0], [0.56, 0.07, 1.86], 0.5, ORANGE);
        for (const sd of [-1, 1]) m.addRoundedBox([0.25 * sd, 0.12, 0], [0.06, 0.06, 1.8], 0.5, [204, 72, 22]);
        for (const u of [-0.55, -0.05, 0.42]) m.addRoundedBox([0.18, 0.12, u], [0.24, 0.02, 0.05], 0.4, BLACK);
    }
    // (the sling loops at the corners)
    for (const c of BAG_CORNERS) m.addEllipsoid(c, [0.025, 0.025, 0.025], { sides: 6, stacks: 4, color: STEEL });
    return m;
}

// A thin beam (its mesh runs from 0 down to -1 along y) from one point to another
function beamBetween(e: pc.Entity, from: pc.Vec3, to: pc.Vec3) {
    const dir = new pc.Vec3(to.x - from.x, to.y - from.y, to.z - from.z);
    const length = dir.length();
    if (length < 0.02) { e.enabled = false; return; }
    dir.mulScalar(1 / length);
    const down = new pc.Vec3(0, -1, 0);
    const axis = new pc.Vec3().cross(down, dir);
    const q = new pc.Quat();
    if (axis.length() > 1e-6) q.setFromAxisAngle(axis.normalize(), Math.acos(Math.max(-1, Math.min(1, down.dot(dir)))) * 180 / Math.PI);
    else if (dir.y > 0) q.setFromAxisAngle(pc.Vec3.RIGHT, 180);
    e.setPosition(from);
    e.setRotation(q);
    e.setLocalScale(1, length, 1);
}
