import * as pc from 'playcanvas';
import { player, placePlayer } from '../player';
import { readInput } from '../input';
import { isMenuOpen, openHeli } from '../menu';
import { showHint, showTrick, setRideControls } from '../hud';
import { skier, stowSkis } from '../skier';
import { snapCamera } from '../camera';
import { career, earn, formatChf, spend } from '../career';
import { registerHeli, heliPrice, type HeliRow } from '../heli';
import { avalancheDanger, dangerLabel, hasKit } from '../avalanche';
import { findTreeCollision } from '../world/obstacles';
import { toLocal } from './geo.ts';
import { createHelicopter, createHelipad, spinRotors, ROTOR_RADIUS, type Helicopter } from './helicopter.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// HELI-SKIING (see heli.ts for the page)
// The helicopter stands on its pad at Zermatt's heliport, at the north
// end of the village. H opens the list of drops: high, untouched runs
// far from the pistes, found on the real mountains when the game
// starts. Book one and the helicopter starts up, flies over, and lands
// on the nearest open, level spot near you (or at the heliport).
// Walk or ski up and press E to get in. It flies you up, keeping well
// clear of the mountains, and lands at the top of the run; you step
// out on your skis facing down the slope, and it flies home.
// --------------------------------------------------

const HELIPORT = { lat: 46.0286, lon: 7.7531 };   // Zermatt's heliport
const CRUISE = 55;                  // m/s (about 200 km/h)
const ACCELERATION = 3.5;           // m/s²
const CLIMB = 6;                    // m/s straight up or down near the ground
const HOVER = 22;                   // metres above a landing spot before going straight down
const CLEARANCE = 110;              // metres above the mountains in flight
const DOOR = 14;                    // metres from the helicopter to get in
const GIVE_UP = 180;                // seconds it waits for you
const WALKED_OFF = 300;             // metres from the pickup: cancelled
const HURRY = 3;
const SPIN_UP = 0.22;               // share of full rotor speed per second

// Drops: where they may be
const DROP_LOWEST = 2900, DROP_HIGHEST = 3950;
const DROP_STEP = 150;              // metres between the spots tried
const DROP_APART = 1800;            // metres between two drops
const DROPS = 6;
const AWAY_FROM_PISTES = 400;       // metres from any piste
const LEAST_VERTICAL = 650;

type Phase = 'parked' | 'starting' | 'toPickup' | 'waiting' | 'flying' | 'dropping' | 'returning';

interface Drop {
    id: string;
    name: string;
    x: number; z: number; y: number;
    heading: number;                // degrees: straight down the run
    vertical: number;
}

interface Flight {
    points: pc.Vec3[];              // the path
    along: number[];                // metres along it at each point
    distance: number;               // how far along it the helicopter is
    speed: number;
}

export class ResortHeli {
    private readonly ground: ResortGround;
    private readonly heli: Helicopter;
    private readonly pad: { x: number; z: number; y: number; heading: number };
    readonly drops: Drop[] = [];
    private phase: Phase = 'parked';
    private spin = 0;
    private readonly rotorState = { angle: 0, tail: 0 };
    private flight: Flight | null = null;
    private position = new pc.Vec3();
    private heading = 0;                         // degrees
    private pitch = 0;
    private roll = 0;
    private lastSpeed = 0;
    private pickup: { x: number; z: number; y: number } | null = null;
    private drop: Drop | null = null;
    private price = 0;
    private waited = 0;
    private run: { name: string; top: number; vertical: number } | null = null;
    private hint = '';
    private call = false;
    private boardWas = false;
    private skipWas = false;
    private guide = 0;              // seconds the guide's warning still shows

    constructor(ground: ResortGround, macro: MacroMaps, keepsClear: (x: number, z: number) => boolean) {
        this.ground = ground;
        this.heli = createHelicopter(macro);
        const [hx, hz] = toLocal(ground.resort.origin, HELIPORT.lon, HELIPORT.lat);
        this.pad = this.findPad(hx, hz, keepsClear);
        this.position.set(this.pad.x, this.pad.y, this.pad.z);
        createHelipad(macro, this.pad.x, this.pad.z, this.pad.heading, (x, z) => ground.drawnHeight(x, z));
        this.heading = this.pad.heading;
        this.findDrops();
        this.place();
        registerHeli({ rows: () => this.rows(), book: id => this.book(id) });
        window.addEventListener('keydown', event => {
            if (event.key.toLowerCase() === 'h' && !event.repeat && !isMenuOpen()) this.call = true;
        });
        console.log(`ALPINE: heliport at ${Math.round(this.pad.x)}, ${Math.round(this.pad.z)}; ${this.drops.length} heli drops: ${this.drops.map(d => `${d.name} (${Math.round(d.y)} m, ${d.vertical} m)`).join('; ')}`);
    }

    // ---------- WHERE IT CAN LAND ----------

    // Level, open ground: nothing within the rotor's reach
    private canLand(x: number, z: number, keepsClear?: (x: number, z: number) => boolean): boolean {
        const g = this.ground;
        const y = g.surfaceHeight(x, z);
        for (let k = 0; k < 8; k++) {
            const a = k / 8 * Math.PI * 2;
            if (Math.abs(g.surfaceHeight(x + Math.cos(a) * 5, z + Math.sin(a) * 5) - y) > 1.3) return false;
        }
        if (findTreeCollision(x, z, ROTOR_RADIUS + 2)) return false;
        if (!g.hasRoom(x, z)) return false;
        if (keepsClear?.(x, z)) return false;
        return true;
    }

    // The nearest spot it can land on, up to `reach` metres away
    private landingNear(x: number, z: number, reach: number): { x: number; z: number; y: number } | null {
        for (let ring = 0; ring <= reach; ring += 6) {
            const count = ring === 0 ? 1 : Math.max(8, Math.round(ring / 4));
            for (let k = 0; k < count; k++) {
                const a = k / count * Math.PI * 2;
                const px = x + Math.cos(a) * ring, pz = z + Math.sin(a) * ring;
                if (this.canLand(px, pz)) return { x: px, z: pz, y: this.ground.surfaceHeight(px, pz) };
            }
        }
        return null;
    }

    private findPad(x: number, z: number, keepsClear: (x: number, z: number) => boolean) {
        for (let ring = 0; ring <= 300; ring += 5) {
            const count = ring === 0 ? 1 : Math.max(8, Math.round(ring / 4));
            for (let k = 0; k < count; k++) {
                const a = k / count * Math.PI * 2;
                const px = x + Math.cos(a) * ring, pz = z + Math.sin(a) * ring;
                if (this.canLand(px, pz, keepsClear)) return { x: px, z: pz, y: this.ground.surfaceHeight(px, pz), heading: 200 };
            }
        }
        return { x, z, y: this.ground.surfaceHeight(x, z), heading: 200 };
    }

    // ---------- THE DROPS ----------
    // High spots, level enough to land on, far from the pistes, with a
    // long run below them: followed straight down the fall line, it
    // mustn't go over cliffs, and must end in a valley or on a piste.
    private findDrops() {
        const g = this.ground, resort = g.resort;
        const t = resort.terrain;
        // squares of 200 m near a piste
        const near = new Set<number>();
        const key = (x: number, z: number) => Math.floor(x / 200) * 100000 + Math.floor(z / 200);
        const reach = Math.ceil(AWAY_FROM_PISTES / 200);
        for (const piste of resort.pistes) {
            for (let i = 0; i < piste.points.length; i++) {
                const [ax, az] = piste.points[i], [bx, bz] = piste.points[Math.min(piste.points.length - 1, i + 1)];
                const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 100));
                for (let s = 0; s <= steps; s++) {
                    const px = ax + (bx - ax) * s / steps, pz = az + (bz - az) * s / steps;
                    for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) near.add(key(px + dx * 200, pz + dz * 200));
                }
            }
        }
        const onPiste = (x: number, z: number) => near.has(key(x, z));
        const height = (x: number, z: number) => g.baseHeight(x, z);

        const found: Drop[] = [];
        const margin = 800;
        const maxX = t.minX + (t.columns - 1) * t.spacing - margin, maxZ = t.minZ + (t.rows - 1) * t.spacing - margin;
        for (let z = t.minZ + margin; z < maxZ; z += DROP_STEP) {
            for (let x = t.minX + margin; x < maxX; x += DROP_STEP) {
                const y = height(x, z);
                if (y < DROP_LOWEST || y > DROP_HIGHEST || onPiste(x, z)) continue;
                // level enough to land on
                const tilt = Math.hypot(height(x + 12, z) - height(x - 12, z), height(x, z + 12) - height(x, z - 12)) / 24;
                if (tilt > 0.3) continue;
                const run = this.followDown(x, z, height, (px, pz) => near.has(key(px, pz)));
                if (!run || run.vertical < LEAST_VERTICAL) continue;
                found.push({ id: '', name: '', x, z, y, heading: run.heading, vertical: Math.round(run.vertical / 10) * 10 });
            }
        }
        // the longest runs first, well apart
        found.sort((a, b) => b.vertical - a.vertical);
        const peaks = resort.peaks ?? [];
        for (const drop of found) {
            if (this.drops.length >= DROPS) break;
            if (this.drops.some(d => Math.hypot(d.x - drop.x, d.z - drop.z) < DROP_APART)) continue;
            // named after the nearest peak
            let name = '', best = 3000;
            for (const peak of peaks) {
                const d = Math.hypot(peak.point[0] - drop.x, peak.point[1] - drop.z);
                if (d < best && !this.drops.some(o => o.name.endsWith(peak.name.split(/\s+[-\/]\s+/)[0]))) { best = d; name = peak.name; }
            }
            // (map names can be long: "Breithorn Occidentale / Westgipfel")
            name = name.split(/\s+[-\/]\s+/)[0];
            drop.name = name ? `Below the ${name}` : `Remote col at ${Math.round(drop.y / 10) * 10} m`;
            drop.id = `drop ${this.drops.length}`;
            this.drops.push(drop);
        }
    }

    // Straight down the fall line from a spot: how far it drops before
    // the slope flattens out (or reaches a piste), or null if it goes
    // over a cliff on the way
    private followDown(x: number, z: number, height: (x: number, z: number) => number, piste: (x: number, z: number) => boolean) {
        const top = height(x, z);
        let heading = 0, steep = 0, flat = 0, rocky = 0;
        for (let step = 0; step < 220; step++) {
            const gx = height(x + 10, z) - height(x - 10, z), gz = height(x, z + 10) - height(x, z - 10);
            const g = Math.hypot(gx, gz) / 20;
            if (step === 0) heading = Math.atan2(-gx, -gz) * 180 / Math.PI;
            if (g > 0.95) { if (++steep > 1) return null; } else steep = 0;       // a cliff
            if (this.ground.rockAt(x, z) > 0.75) { if (++rocky > 3) return null; } else rocky = 0;
            if (g < 0.1) { if (++flat > 3) break; } else flat = 0;
            if (step > 8 && piste(x, z)) break;                                   // down to a piste
            const l = Math.hypot(gx, gz) || 1;
            x -= gx / l * 25;
            z -= gz / l * 25;
        }
        return { vertical: top - height(x, z), heading };
    }

    // ---------- THE PAGE ----------

    private free(): boolean {
        return !player.riding && !player.onCarpet && player.towed < 0 && !player.airborne && !player.gliding && player.crashTimer <= 0;
    }

    private rows(): { rows: HeliRow[]; problem: string } {
        if (this.phase !== 'parked') return { rows: [], problem: 'The helicopter is already flying for you.' };
        if (!this.drops.length) return { rows: [], problem: 'There are no heli drops on this mountain.' };
        const rows = this.drops.map(d => {
            const flight = Math.hypot(this.pad.x - player.x, this.pad.z - player.z) + Math.hypot(d.x - player.x, d.z - player.z);
            return { id: d.id, name: d.name, height: Math.round(d.y), vertical: d.vertical, flight, price: heliPrice(d.vertical, flight) };
        });
        return { rows, problem: '' };
    }

    private book(id: string): string {
        const drop = this.drops.find(d => d.id === id);
        if (!drop || this.phase !== 'parked') return 'That drop is not possible now.';
        const row = this.rows().rows.find(r => r.id === id)!;
        if (career.chf < row.price) return `This drop costs ${formatChf(row.price)}: you have ${formatChf(career.chf)}.`;
        // where it lands for you: the heliport if you're there, else
        // the nearest open, level spot
        const atPad = Math.hypot(player.x - this.pad.x, player.z - this.pad.z) < 120;
        const pickup = atPad ? { x: this.pad.x, z: this.pad.z, y: this.pad.y } : this.landingNear(player.x, player.z, 90);
        if (!pickup) return 'There is nowhere open and level enough to land near you. Go to open ground, or take a taxi to the heliport.';
        this.pickup = pickup;
        this.drop = drop;
        this.price = row.price;
        this.phase = atPad ? 'waiting' : 'starting';
        this.waited = 0;
        showTrick(atPad ? 'YOUR HELICOPTER IS READY' : 'HELICOPTER ON ITS WAY', 2);
        return '';
    }

    // Where the rescue helicopter brings you (beside the heliport, on foot)
    rescueSpot(): { x: number; z: number; heading: number } {
        const h = this.pad.heading * Math.PI / 180;
        return { x: this.pad.x + Math.sin(h) * 14, z: this.pad.z + Math.cos(h) * 14, heading: this.pad.heading };
    }

    // For the map: where to go (the helicopter waiting for you), or where you're going
    mapTarget(): { x: number; z: number } | null {
        if (this.phase === 'starting' || this.phase === 'toPickup' || this.phase === 'waiting') return this.pickup;
        if (this.phase === 'flying' && this.drop) return this.drop;
        return null;
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, racing: boolean) {
        const input = readInput();
        const board = input.board && !this.boardWas;
        this.boardWas = input.board;
        const call = this.call;
        this.call = false;

        // the rotors: turning whenever it's not parked
        const wantSpin = this.phase === 'parked' ? 0 : 1;
        this.spin = Math.max(0, Math.min(1, this.spin + Math.sign(wantSpin - this.spin) * SPIN_UP * dt));
        spinRotors(this.heli, this.spin, dt, this.rotorState);

        switch (this.phase) {
            case 'parked':
                if (call && !racing && this.free()) openHeli();
                this.setHint('');
                break;
            case 'starting':
                this.setHint('THE HELICOPTER IS STARTING UP AT THE HELIPORT · H TO CANCEL');
                if (call) { this.cancel('HELICOPTER CANCELLED'); break; }
                if (this.spin >= 0.98) {
                    this.flight = this.plan(this.position, this.pickup!);
                    this.phase = 'toPickup';
                }
                break;
            case 'toPickup': {
                if (call) { this.cancel('HELICOPTER CANCELLED'); break; }
                if (this.walkedOff()) break;
                const f = this.flight!;
                const seconds = (f.along[f.along.length - 1] - f.distance) / CRUISE + 8;
                const eta = seconds > 60 ? `${Math.ceil(seconds / 60)} MIN` : `${Math.ceil(seconds)} S`;
                this.setHint(`YOUR HELICOPTER IS ON ITS WAY · ${eta} · H TO CANCEL`);
                if (this.fly(dt, 1)) {
                    this.phase = 'waiting';
                    this.waited = 0;
                    showTrick('YOUR HELICOPTER HAS LANDED', 2);
                }
                break;
            }
            case 'waiting': {
                if (call) { this.cancel('HELICOPTER CANCELLED'); break; }
                if (this.walkedOff()) break;
                this.waited += dt;
                if (this.waited > GIVE_UP) { this.cancel('YOUR HELICOPTER COULD NOT WAIT ANY LONGER'); break; }
                const d = Math.hypot(player.x - this.position.x, player.z - this.position.z);
                if (d < DOOR && this.free()) {
                    this.setHint(`HELICOPTER TO ${this.drop!.name.toUpperCase()} · ${formatChf(this.price)} · PRESS E TO GET IN · H TO CANCEL`);
                    if (board) this.getIn();
                } else {
                    this.setHint(`YOUR HELICOPTER IS WAITING ${Math.round(d)} M AWAY · H TO CANCEL`);
                }
                break;
            }
            case 'flying': {
                const skip = input.board && !this.skipWas;
                this.skipWas = input.board;
                if (!player.riding || !player.inTaxi) { this.abandon(); break; }      // moved by the map, a restart...
                const f = this.flight!;
                if (skip && f.distance < f.along[f.along.length - 1] - 120) {
                    f.distance = f.along[f.along.length - 1] - 120;
                    f.speed = Math.min(f.speed, 12);
                    this.move(0);
                    this.sit();
                    snapCamera();
                }
                // (it lifts off once the rotor is up to speed)
                const landed = this.spin >= 0.98 && this.fly(dt, input.accelerate ? HURRY : 1);
                this.sit();
                const left = f.along[f.along.length - 1] - f.distance;
                if (this.spin < 0.98) this.setHint('THE ROTOR IS SPINNING UP · HOLD ON');
                else this.setHint(`FLYING TO ${this.drop!.name.toUpperCase()} · ${(left / 1000).toFixed(1)} KM · HOLD W TO HURRY · E TO SKIP`);
                if (landed) this.getOut();
                break;
            }
            case 'dropping':
                // a moment on the snow, then it lifts off and flies home
                this.waited += dt;
                if (this.waited > 5) {
                    this.flight = this.plan(this.position, this.pad);
                    this.phase = 'returning';
                }
                break;
            case 'returning':
                if (this.fly(dt, 1)) {
                    this.phase = 'parked';
                    this.heading = this.pad.heading;
                    this.place();
                }
                break;
        }
        this.updateRun();
        if (this.guide > 0) {
            this.guide -= dt;
            if (this.guide <= 0) this.setHint('');
        }
    }

    private setHint(text: string) {
        if (text !== this.hint) { this.hint = text; showHint(text); }
    }

    private walkedOff(): boolean {
        const p = this.pickup!;
        if (Math.hypot(player.x - p.x, player.z - p.z) <= WALKED_OFF) return false;
        this.cancel('YOU WENT AWAY · HELICOPTER CANCELLED');
        return true;
    }

    // ---------- FLYING ----------

    // The way there: straight up, across high enough above the
    // mountains, then down and straight down onto the spot
    private plan(from: pc.Vec3, to: { x: number; z: number; y: number }): Flight {
        const g = this.ground;
        const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz);
        const count = Math.max(2, Math.ceil(length / 40) + 1);
        const ground: number[] = [];
        for (let i = 0; i < count; i++) {
            const t = i / (count - 1);
            const x = from.x + dx * t, z = from.z + dz * t;
            // (the highest ground a little to either side too)
            let h = g.surfaceHeight(x, z);
            for (const side of [-30, 30]) h = Math.max(h, g.surfaceHeight(x - dz / (length || 1) * side, z + dx / (length || 1) * side));
            ground.push(h);
        }
        const fromY = from.y + HOVER, toY = to.y + HOVER;
        // the height it wants: clear of the highest ground coming up
        // (less clearance near the ends, where it takes off and lands)
        let alt = ground.map((_, i) => {
            const d = Math.min(i, count - 1 - i) * 40;
            const window = Math.min(8, i, count - 1 - i);
            let high = ground[i];
            for (let j = -window; j <= window; j++) high = Math.max(high, ground[i + j]);
            return high + Math.min(CLEARANCE, 20 + d * 0.4);
        });
        alt[0] = Math.max(alt[0], fromY);
        alt[count - 1] = Math.max(alt[count - 1], toY);
        // smooth, and never closer to the ground than that
        for (let pass = 0; pass < 4; pass++) {
            const next = alt.slice();
            for (let i = 1; i < count - 1; i++) next[i] = Math.max((alt[i - 1] + alt[i] + alt[i + 1]) / 3, ground[i] + Math.min(60, 15 + Math.min(i, count - 1 - i) * 40 * 0.3));
            alt = next;
        }
        const points = [from.clone(), new pc.Vec3(from.x, alt[0], from.z)];
        for (let i = 1; i < count - 1; i++) {
            const t = i / (count - 1);
            points.push(new pc.Vec3(from.x + dx * t, alt[i], from.z + dz * t));
        }
        points.push(new pc.Vec3(to.x, alt[count - 1], to.z), new pc.Vec3(to.x, to.y, to.z));
        const along = [0];
        for (let i = 1; i < points.length; i++) along.push(along[i - 1] + points[i].distance(points[i - 1]));
        return { points, along, distance: 0, speed: 0 };
    }

    // Along the flight; true when it has landed at the end
    private fly(dt: number, hurry: number): boolean {
        const f = this.flight!;
        const total = f.along[f.along.length - 1];
        // which piece it's on: going straight up or down near the ground is slow
        let i = 1;
        while (i < f.along.length - 1 && f.along[i] < f.distance) i++;
        const a = f.points[i - 1], b = f.points[i];
        const vertical = Math.abs(b.y - a.y) > 0.9 * (f.along[i] - f.along[i - 1]);
        const left = total - f.distance;
        let top = vertical ? CLIMB : CRUISE * hurry;
        // slowing down in time for the end of the flight (and its last,
        // slow, straight-down piece)
        top = Math.min(top, Math.sqrt(2 * ACCELERATION * Math.max(0, left - HOVER)) + CLIMB);
        f.speed = f.speed < top ? Math.min(top, f.speed + ACCELERATION * hurry * dt) : top;
        f.distance = Math.min(total, f.distance + f.speed * dt);
        this.move(dt);
        if (f.distance >= total - 0.01) {
            this.flight = null;
            return true;
        }
        return false;
    }

    // Puts the helicopter where the flight says, facing its way, nose
    // down when it speeds up (as real ones do) and banked in turns
    private move(dt: number) {
        const f = this.flight!;
        let i = 1;
        while (i < f.along.length - 1 && f.along[i] < f.distance) i++;
        const a = f.points[i - 1], b = f.points[i];
        const t = Math.min(1, Math.max(0, (f.distance - f.along[i - 1]) / ((f.along[i] - f.along[i - 1]) || 1)));
        this.position.lerp(a, b, t);
        const hx = b.x - a.x, hz = b.z - a.z;
        let turn = 0;
        if (Math.hypot(hx, hz) > 1 && dt > 0) {
            const want = Math.atan2(hx, hz) * 180 / Math.PI;
            const diff = ((want - this.heading + 540) % 360) - 180;
            const step = Math.max(-45 * dt, Math.min(45 * dt, diff * Math.min(1, 2 * dt)));
            this.heading += step;
            turn = step / dt;
        }
        const accel = dt > 0 ? (f.speed - this.lastSpeed) / dt : 0;
        this.lastSpeed = f.speed;
        const wantPitch = Math.max(-10, Math.min(14, f.speed / CRUISE * 7 + accel * 1.2));
        this.pitch += (wantPitch - this.pitch) * Math.min(1, 1.5 * dt);
        this.roll += (-turn * 0.4 - this.roll) * Math.min(1, 2 * dt);
        this.place();
    }

    private place() {
        this.heli.root.setPosition(this.position);
        this.heli.root.setEulerAngles(0, this.heading, 0);
        this.heli.body.setLocalEulerAngles(this.pitch, 0, this.roll);
    }

    // ---------- YOU ----------

    private getIn() {
        if (!spend(this.price)) {
            this.cancel(`YOU CAN'T PAY THE ${formatChf(this.price)}`);
            return;
        }
        const drop = this.drop!;
        this.flight = this.plan(this.position, drop);
        this.phase = 'flying';
        this.skipWas = true;            // (the E that got you in doesn't skip the flight)
        player.riding = true;
        player.inTaxi = true;
        player.inHeli = true;
        player.speed = 0;
        player.airborne = false;
        skier.enabled = false;
        stowSkis(true);
        setRideControls('heli', `HELICOPTER TO ${drop.name}`);
        showTrick(`PAID ${formatChf(this.price)}`, 2);
        this.sit();
    }

    // You, in the cabin (not drawn: behind the tinted glass)
    private sit() {
        player.x = this.position.x;
        player.z = this.position.z;
        player.y = this.position.y + 0.6;
        player.heading = this.heading;
        player.speed = 0;
    }

    // At the top: out on your skis beside the helicopter, facing down the run
    private getOut() {
        const drop = this.drop!;
        const h = drop.heading * Math.PI / 180;
        // (beside it, a few metres down the slope)
        let x = this.position.x + Math.sin(h) * 6 + Math.cos(h) * 3, z = this.position.z + Math.cos(h) * 6 - Math.sin(h) * 3;
        if (findTreeCollision(x, z, 0.6)) { x = this.position.x + Math.sin(h) * 6; z = this.position.z + Math.cos(h) * 6; }
        placePlayer(x, z, drop.heading, false);
        player.inHeli = false;
        skier.enabled = true;
        stowSkis(false);
        snapCamera();
        showTrick(`${drop.name.toUpperCase()} · ${drop.vertical} M OF POWDER BELOW YOU`, 4);
        // the guide's word before you go
        const danger = avalancheDanger();
        const advice = danger >= 4 ? 'STAY OFF THE STEEPEST SLOPES, NO BIG JUMPS'
            : danger === 3 ? 'KEEP AWAY FROM THE STEEP FACES WHERE YOU CAN'
                : 'GOOD SNOW TODAY. STILL: IF IT SLIDES, SKI OUT TO THE SIDE';
        this.guide = 7;
        this.setHint(`GUIDE: AVALANCHE DANGER ${dangerLabel(danger)} · ${advice}${hasKit() ? '' : ' · AND YOU HAVE NO TRANSCEIVER!'}`);
        this.run = { name: drop.name, top: player.y, vertical: drop.vertical };
        this.phase = 'dropping';
        this.waited = 0;
    }

    // The run: ski (most of) it to the bottom for reputation
    private updateRun() {
        const run = this.run;
        if (!run || player.riding) return;
        const down = run.top - player.y;
        if (down >= run.vertical * 0.8) {
            const reputation = Math.round(30 + run.vertical / 25);
            earn(0, reputation, `HELI RUN · ${run.name.toUpperCase()}`);
            career.stats.heliRuns = (career.stats.heliRuns ?? 0) + 1;
            this.run = null;
        } else if (down < -250) {
            this.run = null;            // went back up (a lift, the map...)
        }
    }

    // ---------- CANCELLING ----------

    private cancel(message: string) {
        if (message) showTrick(message, 3);
        this.pickup = null;
        this.drop = null;
        // (back to the heliport, if it had left it)
        if (Math.hypot(this.position.x - this.pad.x, this.position.z - this.pad.z) > 5) {
            this.flight = this.plan(this.position, this.pad);
            this.phase = 'returning';
        } else {
            this.phase = 'parked';
        }
        this.setHint('');
    }

    // Taken out of the flight by something else (the map's teleport, a restart)
    private abandon() {
        player.inHeli = false;
        player.inTaxi = false;
        skier.enabled = true;
        stowSkis(false);
        this.cancel('');
    }
}
