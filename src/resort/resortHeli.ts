import * as pc from 'playcanvas';
import { player, placePlayer } from '../player';
import { readInput } from '../input';
import { isMenuOpen, openHeli } from '../menu';
import { showHint, showTrick, setRideControls } from '../hud';
import { skier, stowSkis } from '../skier';
import { snapCamera } from '../camera';
import { spreadWingsuit } from '../wingsuitFlight';
import { career, earn, formatChf, spend } from '../career';
import { registerHeli, heliPrice, RENT_ID, RENT_PER_MINUTE, RENT_PRICE, type HeliRow } from '../heli';
import { avalancheDanger, dangerLabel, hasKit } from '../avalanche';
import { setHeliSound } from '../audio';
import { cameraEntity } from '../engine';
import { findTreeCollision } from '../world/obstacles';
import { noSnowAt } from '../world/ground';
import { app } from '../engine';
import { MeshBuilder } from '../meshBuilder';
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
const CRUISE = 115;                 // m/s (about 415 km/h: faster than a real one, so the mountains go by)
const ACCELERATION = 12;            // m/s² (nose down hard: it gets going quickly)
const CLIMB = 14;                   // m/s straight up or down near the ground
const HOVER = 22;                   // metres above a landing spot before going straight down
const CLEARANCE = 110;
const JUMP_HEIGHT = 120;            // metres above the ground to jump out in the wingsuit              // metres above the mountains in flight
const DOOR = 14;                    // metres from the helicopter to get in
const GIVE_UP = 180;                // seconds it waits for you
const WALKED_OFF = 300;             // metres from the pickup: cancelled
const HURRY = 3;
const SPIN_UP = 0.5;                // share of full rotor speed per second (2 s: the engine is kept warm)

// Drops: where they may be
const DROP_LOWEST = 2900, DROP_HIGHEST = 3950;
const DROP_STEP = 150;              // metres between the spots tried
const DROP_APART = 1800;            // metres between two drops
const DROPS = 6;
const AWAY_FROM_PISTES = 400;       // metres from any piste
const LEAST_VERTICAL = 650;

// You at the controls (see pilot())
const PILOT_FORWARD = 15;           // m/s² with W
const PILOT_BACK = 9;               // m/s² with S (slowing down, then backwards)
const PILOT_DRAG = 0.13;            // top speed about 15 / 0.13 = 115 m/s (415 km/h)
const PILOT_YAW = 70;               // degrees per second turning (A D)
const PILOT_CLIMB = 14;             // m/s up (SPACE)
const PILOT_SINK = 11;              // m/s down (SHIFT)
const PILOT_CEILING = 5200;         // metres: as high as it goes
const AT_DROP = 150;                // metres from the pin: landed at the drop
const PIN_HEIGHT = 45;              // metres the pin floats above the drop

type Phase = 'parked' | 'starting' | 'toPickup' | 'waiting' | 'piloting' | 'flying' | 'dropping' | 'returning';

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
    private readonly velocity = new pc.Vec3();
    private yawRate = 0;
    private autoWas = false;
    private suitWas = true;         // (V held: jump out in the wingsuit)
    private readonly pin: pc.Entity;
    private load = 0;               // how hard the rotor works (for the sound)
    private loadSpeed = 0;
    private loadHeight = 0;
    // renting it: flying wherever you like, paying by the minute
    private rental = false;
    private rentTime = 0;           // seconds in the air
    private rentPaid = 0;           // CHF paid so far
    private broke = false;          // out of money: flying back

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
        this.pin = createPin();
        // a ring on the snow at each drop, to land in
        for (const d of this.drops) {
            const b = new MeshBuilder();
            const ring: [number, number, number][] = [];
            for (let k = 0; k <= 48; k++) {
                const a = k / 48 * Math.PI * 2;
                const x = d.x + Math.cos(a) * 14, z = d.z + Math.sin(a) * 14;
                ring.push([x, ground.drawnHeight(x, z) + 0.15, z]);
            }
            b.addTube(ring, 0.35, 6, [255, 120, 20]);
            const entity = new pc.Entity(`ring ${d.id}`);
            entity.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), (this.pin.findByName('Pin head') as pc.Entity).render!.meshInstances[0].material!)], castShadows: false });
            this.pin.addChild(entity);
        }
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

    // Free to book: parked at the heliport, or done with you and going home
    private callable(): boolean {
        return this.phase === 'parked' || this.phase === 'returning' || this.phase === 'dropping';
    }

    private rows(): { rows: HeliRow[]; problem: string } {
        if (!this.callable()) return { rows: [], problem: 'The helicopter is already flying for you.' };
        if (!this.drops.length) return { rows: [], problem: 'There are no heli drops on this mountain.' };
        const rows = this.drops.map(d => {
            const flight = Math.hypot(this.pad.x - player.x, this.pad.z - player.z) + Math.hypot(d.x - player.x, d.z - player.z);
            return { id: d.id, name: d.name, height: Math.round(d.y), vertical: d.vertical, flight, price: heliPrice(d.vertical, flight) };
        });
        return { rows, problem: '' };
    }

    private book(id: string): string {
        const rent = id === RENT_ID;
        const drop = rent ? null : this.drops.find(d => d.id === id);
        if ((!drop && !rent) || !this.callable()) return 'That is not possible now.';
        const price = rent ? RENT_PRICE : this.rows().rows.find(r => r.id === id)!.price;
        if (career.chf < price) return `${rent ? 'Renting it' : 'This drop'} costs ${formatChf(price)}: you have ${formatChf(career.chf)}.`;
        // where it lands for you: the heliport if you're there, else
        // the nearest open, level spot
        const atPad = Math.hypot(player.x - this.pad.x, player.z - this.pad.z) < 120;
        const pickup = atPad ? { x: this.pad.x, z: this.pad.z, y: this.pad.y } : this.landingNear(player.x, player.z, 90);
        if (!pickup) return 'There is nowhere open and level enough to land near you. Go to open ground, or take a taxi to the heliport.';
        this.pickup = pickup;
        this.drop = drop ?? null;
        this.price = price;
        this.rental = rent;
        this.waited = 0;
        if (this.phase !== 'parked') {
            // (still out, or on its way home: it turns round and comes for you)
            this.flight = this.plan(this.position, pickup);
            this.phase = 'toPickup';
            showTrick('HELICOPTER ON ITS WAY', 2);
            return '';
        }
        this.phase = atPad ? 'waiting' : 'starting';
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
        const groundY = this.ground.surfaceHeight(this.position.x, this.position.z);
        spinRotors(this.heli, this.spin, dt, this.rotorState, this.position.y - groundY);

        switch (this.phase) {
            case 'parked':
                if (call && !racing && this.free()) openHeli();
                this.setHint('');
                break;
            case 'starting':
                this.setHint('THE HELICOPTER IS STARTING UP AT THE HELIPORT · E TO SKIP THE WAIT · H TO CANCEL');
                if (call) { this.cancel('HELICOPTER CANCELLED'); break; }
                if (board && this.free()) { this.arrive(); break; }
                if (this.spin >= 0.98) {
                    this.flight = this.plan(this.position, this.pickup!);
                    this.phase = 'toPickup';
                }
                break;
            case 'toPickup': {
                if (call) { this.cancel('HELICOPTER CANCELLED'); break; }
                if (this.walkedOff()) break;
                if (board && this.free()) { this.arrive(); break; }
                const f = this.flight!;
                const seconds = (f.along[f.along.length - 1] - f.distance) / CRUISE + 8;
                const eta = seconds > 60 ? `${Math.ceil(seconds / 60)} MIN` : `${Math.ceil(seconds)} S`;
                this.setHint(`YOUR HELICOPTER IS ON ITS WAY · ${eta} · E TO SKIP THE WAIT · H TO CANCEL`);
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
                    if (this.rental) this.setHint(`YOUR RENTED HELICOPTER · ${formatChf(this.price)} + ${formatChf(RENT_PER_MINUTE)} A MINUTE · PRESS E TO GET IN · H TO CANCEL`);
                    else this.setHint(`HELICOPTER TO ${this.drop!.name.toUpperCase()} · ${formatChf(this.price)} · PRESS E TO GET IN · H TO CANCEL`);
                    if (board) this.getIn();
                } else if (this.free()) {
                    // (no need to walk over: E gets you in from here)
                    this.setHint(`YOUR HELICOPTER IS WAITING ${Math.round(d)} M AWAY · E TO GET IN NOW · H TO CANCEL`);
                    if (board) this.getIn();
                } else {
                    this.setHint(`YOUR HELICOPTER IS WAITING ${Math.round(d)} M AWAY · H TO CANCEL`);
                }
                break;
            }
            case 'piloting':
                if (!player.riding || !player.inTaxi) { this.abandon(); break; }      // moved by the map, a restart...
                this.pilot(dt, input);
                break;
            case 'flying': {
                const skip = input.board && !this.skipWas;
                this.skipWas = input.board;
                if (!player.riding || !player.inTaxi) { this.abandon(); break; }      // moved by the map, a restart...
                // G: take the controls back
                const take = input.glide && !this.autoWas;
                this.autoWas = input.glide;
                if (this.rental) this.payRent(dt);
                if (take && this.spin >= 0.98 && !this.broke) {
                    this.flight = null;
                    this.velocity.set(Math.sin(this.heading * Math.PI / 180), 0, Math.cos(this.heading * Math.PI / 180)).mulScalar(this.lastSpeed);
                    this.phase = 'piloting';
                    if (this.rental) {
                        this.drop = null;           // (no pin: fly wherever you like)
                        setRideControls('rental');
                    } else {
                        setRideControls('pilot', `FLYING TO ${this.drop!.name}`);
                    }
                    break;
                }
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
                else if (this.rental) this.setHint(`${this.broke ? 'OUT OF MONEY: ' : ''}AUTOPILOT BACK TO THE HELIPORT · ${(left / 1000).toFixed(1)} KM · ${this.meter()}${this.broke ? '' : ' · G TO FLY IT YOURSELF'}`);
                else this.setHint(`AUTOPILOT TO ${this.drop!.name.toUpperCase()} · ${(left / 1000).toFixed(1)} KM · HOLD W TO HURRY · E TO SKIP · G TO FLY IT YOURSELF`);
                if (landed) this.getOut(!this.rental);
                break;
            }
            case 'dropping':
                // a moment on the snow, then it lifts off and flies home
                // (H calls it back for you)
                if (call && !racing && this.free()) { openHeli(); break; }
                this.waited += dt;
                if (this.waited > 5) {
                    // (already home: it just stops)
                    if (Math.hypot(this.position.x - this.pad.x, this.position.z - this.pad.z) < 5) {
                        this.phase = 'parked';
                    } else {
                        this.flight = this.plan(this.position, this.pad);
                        this.phase = 'returning';
                    }
                }
                break;
            case 'returning':
                if (call && !racing && this.free()) openHeli();
                if (this.phase === 'returning' && this.flight && this.fly(dt, 1)) {
                    this.phase = 'parked';
                    this.heading = this.pad.heading;
                    this.place();
                }
                break;
        }
        this.updatePin();
        this.updateSound(dt);
        this.updateRun();
        if (this.guide > 0) {
            this.guide -= dt;
            if (this.guide <= 0) this.setHint('');
        }
    }

    // E while it starts up or flies over: it's there now, landed at the
    // pickup with its rotor turning, nose towards you
    private arrive() {
        const p = this.pickup!;
        this.flight = null;
        this.position.set(p.x, p.y, p.z);
        this.heading = Math.atan2(player.x - p.x, player.z - p.z) * 180 / Math.PI;
        this.pitch = 0;
        this.roll = 0;
        this.lastSpeed = 0;
        this.spin = 1;
        this.place();
        this.phase = 'waiting';
        this.waited = 0;
        showTrick('YOUR HELICOPTER HAS LANDED', 2);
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

    // ---------- YOU FLY IT ----------
    // W S speed up and slow down (the nose dips and lifts), A D turn,
    // SPACE climbs, SHIFT sinks, nothing: it holds its height. Land
    // (SHIFT down onto level snow) and press E to get out. G: autopilot.
    private pilot(dt: number, input: ReturnType<typeof readInput>) {
        const g = this.ground;
        const ready = this.spin >= 0.98;
        const exit = input.board && !this.skipWas;
        this.skipWas = input.board;
        const auto = input.glide && !this.autoWas;
        this.autoWas = input.glide;
        const jump = input.wingsuit && !this.suitWas;
        this.suitWas = input.wingsuit;
        const h = this.heading * Math.PI / 180;
        const fx = Math.sin(h), fz = Math.cos(h), sx = Math.cos(h), sz = -Math.sin(h);
        const v = this.velocity;
        let forward = v.x * fx + v.z * fz, side = v.x * sx + v.z * sz;
        const ground = g.surfaceHeight(this.position.x, this.position.z);
        const onGround = this.position.y - ground < 0.35;
        if (this.rental) this.payRent(dt);
        if (this.rental && ready && (auto || this.broke)) {
            // the autopilot flies you home (and lands it at the heliport)
            this.homeward();
            return;
        }
        if (auto && ready && this.drop) {
            // the autopilot flies you there (as when you just ride along)
            this.flight = this.plan(this.position, this.drop!);
            this.flight.speed = Math.hypot(v.x, v.z);
            this.phase = 'flying';
            setRideControls('heli', `HELICOPTER TO ${this.drop!.name}`);
            return;
        }
        if (ready) {
            const push = (input.accelerate ? PILOT_FORWARD : 0) - (input.brake ? PILOT_BACK : 0);
            // (on the skids it only moves once it's off the snow)
            if (!onGround || input.jump) forward += push * dt;
            forward -= forward * PILOT_DRAG * dt;
            side -= side * Math.min(1, 2.5 * dt);
            const turn = (input.left ? 1 : 0) - (input.right ? 1 : 0);
            this.yawRate += (turn * PILOT_YAW - this.yawRate) * Math.min(1, 3 * dt);
            if (onGround && !input.jump) this.yawRate *= Math.max(0, 1 - 6 * dt);
            this.heading += this.yawRate * dt;
            const wantUp = input.jump ? PILOT_CLIMB : input.grab ? -PILOT_SINK : 0;
            v.y += Math.max(-6 * dt, Math.min(6 * dt, wantUp - v.y));
        } else {
            forward = side = 0;
            v.y = 0;
        }
        const nh = this.heading * Math.PI / 180;
        v.x = Math.sin(nh) * forward + Math.cos(nh) * side;
        v.z = Math.cos(nh) * forward - Math.sin(nh) * side;
        const p = this.position;
        p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
        p.y = Math.min(p.y, PILOT_CEILING);
        // the snow: it sits on its skids; flown into the hillside, it stops
        const below = g.surfaceHeight(p.x, p.z);
        if (p.y < below) {
            const speed = Math.hypot(v.x, v.z);
            if (speed > 15 || v.y < -8) {
                showTrick('TOO LOW! PULL UP (SPACE)', 1.5);
                v.x *= 0.15; v.z *= 0.15;
            } else {
                // (sliding on the skids: the snow slows it quickly)
                v.x *= Math.exp(-4 * dt); v.z *= Math.exp(-4 * dt);
            }
            p.y = below;
            if (v.y < 0) v.y = 0;
        }
        // houses, trees and lift towers: never into them near the ground
        if (p.y - below < 15) {
            const hit = findTreeCollision(p.x, p.z, ROTOR_RADIUS);
            if (hit) {
                const dx = p.x - hit.x, dz = p.z - hit.z, d = Math.hypot(dx, dz) || 1;
                p.x = hit.x + dx / d * (hit.radius + ROTOR_RADIUS + 0.05);
                p.z = hit.z + dz / d * (hit.radius + ROTOR_RADIUS + 0.05);
                v.x *= 0.2; v.z *= 0.2;
            }
        }
        // the nose dips speeding up, lifts slowing down; it banks in turns
        const accel = dt > 0 ? (forward - this.lastSpeed) / dt : 0;
        this.lastSpeed = forward;
        const wantPitch = Math.max(-12, Math.min(14, forward / CRUISE * 7 + accel * 1.1));
        this.pitch += (wantPitch - this.pitch) * Math.min(1, 2 * dt);
        this.roll += (-this.yawRate * 0.35 * Math.min(1, Math.abs(forward) / 15) - this.roll) * Math.min(1, 2 * dt);
        if (p.y - below < 0.4) { this.pitch *= 0.9; this.roll *= 0.9; }
        this.place();
        this.sit();
        player.speed = Math.hypot(v.x, v.z);            // (for the speedometer)

        const landed = p.y - below < 0.35 && Math.hypot(v.x, v.z) < 3;
        if (this.rental) {
            // V: out of the door in the wingsuit (high enough to fly)
            if (jump && ready) {
                if (p.y - below >= JUMP_HEIGHT) { this.jumpOut(); return; }
                showTrick(`TOO LOW TO JUMP · CLIMB (SPACE) TO ${JUMP_HEIGHT} M ABOVE THE GROUND`, 2);
            }
            // anywhere you like
            if (!ready) this.setHint('THE ROTOR IS SPINNING UP · HOLD ON');
            else if (landed && exit) {
                if (this.tooSteep(p.x, p.z)) showTrick('TOO STEEP HERE: LAND ON LEVEL SNOW', 2);
                else this.getOut(false);
            } else {
                const high = Math.round(p.y - below);
                this.setHint(`${landed ? 'LANDED · E TO GET OUT' : `${Math.round(p.y)} M · ${high} M ABOVE THE GROUND${high >= JUMP_HEIGHT ? ' · V TO JUMP OUT IN THE WINGSUIT' : ''}`} · ${this.meter()} · G: BACK TO THE HELIPORT`);
            }
            return;
        }

        // where to: the pin
        const drop = this.drop!;
        const toX = drop.x - p.x, toZ = drop.z - p.z, far = Math.hypot(toX, toZ);
        if (!ready) {
            this.setHint('THE ROTOR IS SPINNING UP · HOLD ON');
        } else if (landed && exit) {
            if (this.tooSteep(p.x, p.z)) showTrick('TOO STEEP HERE: LAND ON LEVEL SNOW', 2);
            else { this.getOut(far < AT_DROP); return; }
        } else if (far < AT_DROP) {
            this.setHint(landed ? 'LANDED AT THE DROP · PRESS E TO GET OUT' : `YOU'RE AT THE DROP · SHIFT TO GO DOWN AND LAND IN THE RING · ${Math.round(p.y - below)} M ABOVE THE SNOW`);
        } else {
            const bearing = Math.atan2(toX, toZ) * 180 / Math.PI;
            const off = ((bearing - this.heading) % 360 + 540) % 360 - 180;
            const way = Math.abs(off) < 12 ? 'STRAIGHT AHEAD' : Math.abs(off) > 150 ? 'BEHIND YOU' : `${Math.round(Math.abs(off))}° ${off > 0 ? 'LEFT' : 'RIGHT'}`;
            const climb = drop.y + 60 > p.y ? ' · CLIMB (SPACE): IT IS HIGHER UP' : '';
            this.setHint(`FLY TO THE PIN · ${(far / 1000).toFixed(1)} KM · ${way}${climb}${landed ? ' · E TO GET OUT HERE' : ''}`);
        }
    }

    // ---------- RENTED ----------

    // The meter: time in the air and what it has cost so far
    private meter(): string {
        const t = Math.floor(this.rentTime);
        return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} · ${formatChf(this.price + this.rentPaid)}`;
    }

    // Every minute in the air is paid as it starts (after the first,
    // which the rental price covers). Out of money: the pilot flies it home.
    private payRent(dt: number) {
        if (this.spin < 0.98 || this.broke) return;
        const before = Math.floor(this.rentTime / 60);
        this.rentTime += dt;
        if (Math.floor(this.rentTime / 60) === before) return;
        if (spend(RENT_PER_MINUTE)) {
            this.rentPaid += RENT_PER_MINUTE;
            showTrick(`ANOTHER MINUTE · ${formatChf(RENT_PER_MINUTE)}`, 1.5);
        } else {
            this.broke = true;
            showTrick('OUT OF MONEY · THE PILOT IS TAKING YOU BACK', 3);
        }
    }

    // The autopilot back to the heliport, landing it there
    private homeward() {
        const v = this.velocity;
        this.drop = { id: 'heliport', name: 'the heliport', x: this.pad.x, z: this.pad.z, y: this.pad.y, heading: this.pad.heading, vertical: 0 };
        this.flight = this.plan(this.position, this.pad);
        this.flight.speed = Math.hypot(v.x, v.z);
        this.phase = 'flying';
        this.autoWas = true;
        setRideControls('heli', 'BACK TO THE HELIPORT');
    }

    private tooSteep(x: number, z: number): boolean {
        const g = this.ground, y = g.surfaceHeight(x, z);
        for (let k = 0; k < 8; k++) {
            const a = k / 8 * Math.PI * 2;
            if (Math.abs(g.surfaceHeight(x + Math.cos(a) * 4, z + Math.sin(a) * 4) - y) > 1.6) return true;
        }
        return false;
    }

    // Its sound: from where the camera hears it (see audio.ts)
    private updateSound(dt: number) {
        if (dt <= 0) return;
        const cam = cameraEntity.getPosition(), right = cameraEntity.right, p = this.position;
        const d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
        const pan = ((p.x - cam.x) * right.x + (p.y - cam.y) * right.y + (p.z - cam.z) * right.z) / (d || 1);
        // working hard: speeding up or climbing
        const speed = Math.hypot(this.velocity.x, this.velocity.z) || (this.flight?.speed ?? 0);
        const gaining = Math.max(0, (speed - this.loadSpeed) / dt) / 4 + Math.max(0, (p.y - this.loadHeight) / dt) / 6;
        this.loadSpeed = speed;
        this.loadHeight = p.y;
        this.load += (Math.min(1, gaining) - this.load) * Math.min(1, dt * 2);
        setHeliSound(this.spin, d, player.inHeli, pan, this.load);
    }

    // The pin over the drop (and its ring on the snow), while you're on your way
    private updatePin() {
        const show = (this.phase === 'piloting' || this.phase === 'flying') && !!this.drop;
        this.pin.enabled = show;
        if (!show) return;
        const d = this.drop!;
        const cam = this.position;
        // (bigger far away, so it's always easy to see)
        const far = Math.hypot(d.x - cam.x, d.z - cam.z, d.y - cam.y);
        const scale = Math.max(1.5, far / 180);
        for (const child of this.pin.children) if (child.name.startsWith('ring ')) child.enabled = child.name === `ring ${d.id}`;
        const head = this.pin.findByName('Pin head')!;
        head.setPosition(d.x, d.y + PIN_HEIGHT * Math.min(scale, 3), d.z);
        head.setLocalScale(scale, scale, scale);
        head.setEulerAngles(0, (performance.now() / 20) % 360, 0);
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
        const drop = this.drop;
        this.flight = null;
        this.phase = 'piloting';
        this.velocity.set(0, 0, 0);
        this.yawRate = 0;
        this.skipWas = true;            // (the E that got you in doesn't get you out again)
        this.autoWas = true;
        player.riding = true;
        player.inTaxi = true;
        player.inHeli = true;
        player.speed = 0;
        player.airborne = false;
        skier.enabled = false;
        stowSkis(true);
        if (this.rental) {
            this.rentTime = 0;
            this.rentPaid = 0;
            this.broke = false;
            setRideControls('rental');
        } else {
            setRideControls('pilot', `FLYING TO ${drop!.name}`);
        }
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

    // At the top: out on your skis beside the helicopter, facing down the
    // run (or, landed somewhere else, down the slope there)
    private getOut(atDrop = true) {
        const drop = this.drop;
        const g = this.ground;
        let heading = drop?.heading ?? this.heading;
        if (!atDrop || !drop) {
            const x = this.position.x, z = this.position.z;
            heading = Math.atan2(g.surfaceHeight(x - 5, z) - g.surfaceHeight(x + 5, z), g.surfaceHeight(x, z - 5) - g.surfaceHeight(x, z + 5)) * 180 / Math.PI;
        }
        const h = heading * Math.PI / 180;
        // (beside it, a few metres down the slope)
        let x = this.position.x + Math.sin(h) * 6 + Math.cos(h) * 3, z = this.position.z + Math.cos(h) * 6 - Math.sin(h) * 3;
        if (findTreeCollision(x, z, 0.6)) { x = this.position.x + Math.sin(h) * 6; z = this.position.z + Math.cos(h) * 6; }
        // (on foot where there's no snow: at the heliport in the village)
        placePlayer(x, z, heading, !!noSnowAt(x, z) || Math.hypot(x - this.pad.x, z - this.pad.z) < 40);
        player.inHeli = false;
        skier.enabled = true;
        stowSkis(false);
        snapCamera();
        this.velocity.set(0, 0, 0);
        this.pitch = this.roll = 0;
        this.place();
        if (this.rental) {
            showTrick(`OUT OF THE HELICOPTER · ${this.meter()} IN ALL`, 4);
            this.rental = false;
            this.drop = null;
            this.run = null;
            this.phase = 'dropping';
            this.waited = 0;
            this.setHint('');
            return;
        }
        if (!atDrop || !drop) {
            showTrick('OUT OF THE HELICOPTER · NOT AT THE DROP: NO HELI RUN THIS TIME', 4);
            this.run = null;
            this.phase = 'dropping';
            this.waited = 0;
            this.setHint('');
            return;
        }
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

    // Out of the door in flight, in the wingsuit (wingsuitFlight.ts): the
    // rental ends and the pilot flies it home
    private jumpOut() {
        const v = this.velocity, p = this.position;
        const h = this.heading * Math.PI / 180;
        showTrick(`OUT OF THE DOOR!  ·  ${this.meter()} IN ALL`, 3);
        this.rental = false;
        this.drop = null;
        this.run = null;
        player.riding = false;
        player.inTaxi = false;
        player.inHeli = false;
        player.onFoot = false;
        player.crashTimer = 0;
        player.landedRotation = 0;
        player.airRotation = 0;
        player.flipRotation = 0;
        skier.enabled = true;
        stowSkis(false);
        // (out of the side door, below the skids)
        player.x = p.x + Math.cos(h) * 1.5;
        player.z = p.z - Math.sin(h) * 1.5;
        player.y = p.y - 1.5;
        player.heading = this.heading;
        player.speed = Math.max(0.5, v.x * Math.sin(h) + v.z * Math.cos(h));
        player.verticalVelocity = Math.min(0, v.y);
        player.airborne = true;
        player.airTime = 0;
        spreadWingsuit(player);
        snapCamera();
        this.flight = this.plan(this.position, this.pad);
        this.flight.speed = Math.hypot(v.x, v.z);
        this.phase = 'returning';
        this.setHint('');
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
        this.rental = false;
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

// The pin over a heli drop: a big orange map pin floating above it, and
// a ring on the snow to land in. Drawn without shading, so it stands
// out from far away.
function createPin(): pc.Entity {
    const root = new pc.Entity('Heli pin');
    const material = new pc.StandardMaterial();
    material.useLighting = false;
    material.diffuse = new pc.Color(0, 0, 0);
    material.emissive = new pc.Color(1, 1, 1);
    material.emissiveVertexColor = true;
    material.useFog = false;            // (bright even far away, through the haze)
    material.update();
    const b = new MeshBuilder();
    const ORANGE: [number, number, number] = [255, 120, 20], WHITE: [number, number, number] = [255, 255, 255];
    // (the head: a ball with a white dot, the tip pointing down at the drop)
    b.addEllipsoid([0, 7, 0], [4, 4, 4], { sides: 18, stacks: 10, color: ORANGE });
    b.addEllipsoid([0, 7, 0], [1.7, 1.7, 4.15], { sides: 12, stacks: 6, color: WHITE });
    b.addLoft([[0.01, 0], [1.2, 2], [3.3, 5.2], [0.01, 7]].map(([r, y]) => ({ x: 0, y, z: 0, w: r, d: r })), { sides: 18, color: () => ORANGE });
    const head = new pc.Entity('Pin head');
    head.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)], castShadows: false });
    root.addChild(head);
    root.enabled = false;
    app.root.addChild(root);
    return root;
}
