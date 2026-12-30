import * as pc from 'playcanvas';
import { player, placePlayer } from '../player';
import { readInput } from '../input';
import { isMenuOpen, openHeli } from '../menu';
import { showHint, showTrick, setRideControls } from '../hud';
import { skier, stowSkis } from '../skier';
import { snapCamera } from '../camera';
import { spreadWingsuit } from '../wingsuitFlight';
import { isOpen, lockedText } from '../unlocks';
import { career, earn } from '../career';
import { homePadNear, registerHeli, roofPad, registerPadFinder, RENT_ID, RESCUE_ID, type HeliRow } from '../heli';
import { avalancheDanger, dangerLabel, hasKit } from '../avalanche';
import { setHeliSound } from '../audio';
import { cameraEntity } from '../engine';
import { findTreeCollision } from '../world/obstacles';
import { noSnowAt } from '../world/ground';
import { app } from '../engine';
import { MeshBuilder } from '../meshBuilder';
import { toLocal } from './geo.ts';
import { createHelicopter, createHelipad, repaintHelicopter, spinRotors, ROTOR_RADIUS, ROTOR_HEIGHT, type Helicopter } from './helicopter.ts';
import { HeliRescue } from './heliRescue.ts';
import type { Person } from './resortSkiers.ts';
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
// out with your skis on your shoulder (F puts them on), and it flies home.
// Once the penthouse is yours, home is the helipad on its roof
// (roofHelipad.ts): the helicopter stands there, you walk up and get in,
// and landing there you step out into your home.
// --------------------------------------------------

const HELIPORT = { lat: 46.0286, lon: 7.7531 };   // Zermatt's heliport
const CRUISE = 115;                 // m/s (about 415 km/h: faster than a real one, so the mountains go by)
const ACCELERATION = 12;            // m/s² (nose down hard: it gets going quickly)
const CLIMB = 14;                   // m/s straight up or down near the ground
const HOVER = 22;                   // metres above a landing spot before going straight down
const CLEARANCE = 110;              // metres above the mountains in flight
const SLANT = 0.7;                  // how steeply it climbs and comes down on the way (metres up per metre on)
const JUMP_HEIGHT = 120;            // metres above the ground to jump out in the wingsuit
const DOOR = 14;                    // metres from the helicopter to get in
const GIVE_UP = 180;                // seconds it waits for you
const WALKED_OFF = 300;             // metres from the pickup: cancelled
const SPIN_UP = 0.5;                // share of full rotor speed per second (2 s: the engine is kept warm)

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
const PILOT_SLIDE = 6;              // m/s² sideways (Q E)
const HOVER_HOLD = 2.5;             // on a rescue: how quickly it comes to a hover with nothing pressed (per second)

// Your pin on the piste map
const AT_PIN = 250;                 // metres: already there (G flies you home)
const PIN_LANDING = 220;            // how far from it a landing spot may be
const PIN_HOVER = 45;               // nowhere to land: it hovers this high above it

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
    heading: number | null;         // the way it turns coming down (home: as its pad lies)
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
    private waited = 0;
    private run: { name: string; top: number; vertical: number } | null = null;
    private hint = '';
    private call = false;
    private boardWas = false;
    private skipWas = false;
    private skisOff = false;        // (taking your skis off to get in)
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
    private broke = false;          // out of money: flying back
    // your pin on the piste map (mapPin.ts): the autopilot flies you there
    private mapPin: () => { x: number; z: number } | null = () => null;
    private pinned: { x: number; z: number } | null = null;     // the one it's flying to
    private homePin: string | null = null;                      // flying home: the pin there was then
    private pinHover = false;       // (nowhere level there: it hovers above it)
    // a rescue flight with the winch (heliRescue.ts)
    readonly rescue: HeliRescue;
    private rescueCall = false;
    private slopeWarned = 0;
    // stepping in from your home, or out into it (a short fade)
    private stepping = false;
    private leaveHome: (then: () => void) => boolean = () => false;

    constructor(ground: ResortGround, macro: MacroMaps, keepsClear: (x: number, z: number) => boolean) {
        this.ground = ground;
        this.heli = createHelicopter(macro);
        this.rescue = new HeliRescue(ground, this.heli.body);
        const [hx, hz] = toLocal(ground.resort.origin, HELIPORT.lon, HELIPORT.lat);
        this.pad = this.findPad(hx, hz, keepsClear);
        this.position.set(this.pad.x, this.pad.y, this.pad.z);
        createHelipad(macro, this.pad.x, this.pad.z, this.pad.heading, (x, z) => ground.drawnHeight(x, z));
        this.heading = this.pad.heading;
        // (it's your own helicopter: no ready-made drops, you fly it
        // wherever you like)
        this.place();
        this.pin = createPin();
        // (a spot for your own helipad: open and level, clear of the house)
        registerPadFinder((x, z) => {
            for (let ring = 16; ring <= 220; ring += 5) {
                const count = Math.max(8, Math.round(ring / 3));
                for (let k = 0; k < count; k++) {
                    const a = k / count * Math.PI * 2;
                    const px = x + Math.cos(a) * ring, pz = z + Math.sin(a) * ring;
                    if (this.canLand(px, pz, keepsClear)) return { x: px, z: pz, y: this.ground.surfaceHeight(px, pz) };
                }
            }
            return null;
        });
        registerHeli({ rows: () => this.rows(), book: id => this.book(id), repaint: () => repaintHelicopter(this.heli) });
        window.addEventListener('keydown', event => {
            if (event.key.toLowerCase() === 'h' && !event.repeat && !isMenuOpen()) this.call = true;
        });
        console.log(`ALPINE: heliport at ${Math.round(this.pad.x)}, ${Math.round(this.pad.z)}; ${this.drops.length} heli drops: ${this.drops.map(d => `${d.name} (${Math.round(d.y)} m, ${d.vertical} m)`).join('; ')}`);
    }

    // Getting in from inside a home: the home is put away first (homeInterior.ts)
    setHome(leave: (then: () => void) => boolean) {
        this.leaveHome = leave;
    }

    // ---------- THE HELIPAD ON YOUR ROOF ----------

    // Where it lives: on your penthouse's roof, or at the heliport
    private stand(): { x: number; z: number; y: number; heading: number } {
        const roof = roofPad();
        return roof ? { x: roof.x, z: roof.z, y: roof.y, heading: roof.roof!.heading } : this.pad;
    }

    private atStand(): boolean {
        const s = this.stand(), p = this.position;
        return Math.hypot(p.x - s.x, p.z - s.z) < 7 && Math.abs(p.y - s.y) < 3;
    }

    private standName(): string {
        return roofPad() ? 'YOUR ROOF' : 'THE HELIPORT';
    }

    // How far (x, z) is inside the roof's deck, from its edge (less than 0: beside it)
    private overDeck(x: number, z: number): number {
        const roof = roofPad();
        if (!roof) return -Infinity;
        const a = roof.roof!.heading * Math.PI / 180, dx = x - roof.x, dz = z - roof.z;
        return roof.roof!.half - Math.max(Math.abs(dx * Math.cos(a) - dz * Math.sin(a)), Math.abs(dx * Math.sin(a) + dz * Math.cos(a)));
    }

    // What's under it at height y: the snow, or the deck on your roof
    private floor(x: number, z: number, y: number): number {
        const ground = this.ground.surfaceHeight(x, z);
        const roof = roofPad();
        return roof && this.overDeck(x, z) > 0 && y > roof.y - 1.5 ? Math.max(ground, roof.y) : ground;
    }

    // (over the hotel, coming in to its roof: above the houses there)
    private aboveRoof(p: pc.Vec3): boolean {
        const roof = roofPad();
        return !!roof && p.y > roof.y - 0.5 && Math.hypot(p.x - roof.x, p.z - roof.z) < 30;
    }

    // Standing on your roof with it
    private upThere(): boolean {
        return !!roofPad()?.roof!.onIt();
    }

    // It, standing on your roof: circles to walk round (cabin, tail)
    circles(): { x: number; z: number; r: number }[] {
        const p = this.position;
        if (this.overDeck(p.x, p.z) < -2 || p.y > roofPad()!.y + 2.5 || p.y < roofPad()!.y - 1) return [];
        const h = this.heading * Math.PI / 180;
        return [[1.7, 0.95], [0.6, 1.1], [-0.6, 1.1], [-1.7, 0.8], [-3, 0.35], [-3.9, 0.35], [-4.8, 0.45], [-5.6, 0.5], [-6.5, 0.45]]
            .map(([along, r]) => ({ x: p.x + Math.sin(h) * along, z: p.z + Math.cos(h) * along, r }));
    }

    // For the rescue flights: the injured skier's figure, and the named
    // places to say where a call is
    setRescueHelpers(makeCasualty: () => Person, places: { name: string; x: number; z: number }[]) {
        this.rescue.setHelpers(makeCasualty, places);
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
        const rows = this.drops.map(d => {
            const flight = Math.hypot(this.pad.x - player.x, this.pad.z - player.z) + Math.hypot(d.x - player.x, d.z - player.z);
            return { id: d.id, name: d.name, height: Math.round(d.y), vertical: d.vertical, flight, price: 0 };
        });
        return { rows, problem: '' };
    }

    private book(id: string): string {
        const rescue = id === RESCUE_ID;
        const rent = id === RENT_ID || rescue;
        const drop = rent ? null : this.drops.find(d => d.id === id);
        if ((!drop && !rent) || !this.callable()) return 'That is not possible now.';
        // where it lands for you: the heliport if you're there, else
        // the nearest open, level spot
        const atPad = Math.hypot(player.x - this.pad.x, player.z - this.pad.z) < 120;
        // (near home, with your own helipad: it lands there)
        const home = homePadNear(player.x, player.z);
        const pickup = atPad ? { x: this.pad.x, z: this.pad.z, y: this.pad.y }
            : home && Math.hypot(player.x - home.x, player.z - home.z) < 250 ? home
            : this.landingNear(player.x, player.z, 90);
        if (!pickup) return 'There is nowhere open and level enough to land near you. Go to open ground, or take a taxi to the heliport.';
        this.pickup = pickup;
        this.drop = drop ?? null;
        this.rental = rent;
        this.rescueCall = rescue;
        this.waited = 0;
        if (this.phase !== 'parked') {
            // (still out, or on its way home: it turns round and comes for you)
            this.flight = this.plan(this.position, pickup);
            this.phase = 'toPickup';
            showTrick('HELICOPTER ON ITS WAY', 2);
            return '';
        }
        // (standing right where you want it?)
        const here = Math.hypot(pickup.x - this.position.x, pickup.z - this.position.z) < 7;
        this.phase = here ? 'waiting' : 'starting';
        showTrick(here ? 'YOUR HELICOPTER IS READY' : 'HELICOPTER ON ITS WAY', 2);
        return '';
    }

    // Your pin on the piste map
    setMapPin(pin: () => { x: number; z: number } | null) {
        this.mapPin = pin;
    }

    // Where the rescue helicopter brings you (beside the heliport, on foot)
    rescueSpot(): { x: number; z: number; heading: number } {
        const h = this.pad.heading * Math.PI / 180;
        return { x: this.pad.x + Math.sin(h) * 14, z: this.pad.z + Math.cos(h) * 14, heading: this.pad.heading };
    }

    // For the map: where to go (the helicopter waiting for you), or where you're going
    mapTarget(): { x: number; z: number } | null {
        if (this.rescue.active) return this.rescue.target(this.pad);
        if (this.phase === 'starting' || this.phase === 'toPickup' || this.phase === 'waiting') return this.pickup;
        if (this.phase === 'flying' && this.drop && !this.pinned) return this.drop;
        return null;
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, racing: boolean) {
        const input = readInput();
        const board = input.board && !this.boardWas;
        this.boardWas = input.board;
        let call = this.call;
        this.call = false;
        if (call && !isOpen('helicopter')) {
            call = false;
            showTrick(lockedText('helicopter'), 1.8);
        }

        // the rotors: turning whenever it's not parked
        const wantSpin = this.phase === 'parked' ? 0 : 1;
        this.spin = Math.max(0, Math.min(1, this.spin + Math.sign(wantSpin - this.spin) * SPIN_UP * dt));
        const groundY = this.floor(this.position.x, this.position.z, this.position.y);
        // (your roof's deck is swept: no snow to blow about there)
        const swept = this.overDeck(this.position.x, this.position.z) > -3 && this.aboveRoof(this.position);
        spinRotors(this.heli, this.spin, dt, this.rotorState, swept ? Infinity : this.position.y - groundY);
        if (this.stepping) return;
        // your skis are off: in you get (or not: you fell over, the map took you away)
        if (this.skisOff) {
            const waiting = this.phase === 'waiting' && !player.riding && player.crashTimer <= 0;
            if (waiting && player.gearChange === 'off') return;
            this.skisOff = false;
            if (waiting && player.onFoot) { this.getIn(); return; }
        }
        // (indoors, E is for the bed: you get in up on the roof)
        const reach = !player.indoors || this.upThere();

        switch (this.phase) {
            case 'parked': {
                if (!this.atStand()) {
                    // (the penthouse just bought or sold: it lives somewhere else now)
                    const s = this.stand();
                    this.position.set(s.x, s.y, s.z);
                    this.heading = s.heading;
                    this.place();
                }
                if (call && !racing && this.free()) { this.setHint(''); openHeli(); break; }
                // on your roof: just walk up to it and get in
                const near = this.upThere() && Math.hypot(player.x - this.position.x, player.z - this.position.z) < 6;
                this.setHint(near && !racing ? 'YOUR HELICOPTER · E TO GET IN · H: ITS PAGE' : '');
                if (near && !racing && board) {
                    this.rental = true;
                    this.rescueCall = false;
                    this.drop = null;
                    this.board();
                }
                break;
            }
            case 'starting':
                this.setHint(`THE HELICOPTER IS STARTING UP ${roofPad() ? 'ON YOUR ROOF' : 'AT THE HELIPORT'}${reach ? ' · E TO SKIP THE WAIT' : ''} · H TO CANCEL`);
                if (call) { this.cancel('HELICOPTER CANCELLED'); break; }
                if (board && reach && this.free()) { this.arrive(); break; }
                if (this.spin >= 0.98) {
                    this.flight = this.plan(this.position, this.pickup!);
                    this.phase = 'toPickup';
                }
                break;
            case 'toPickup': {
                if (call) { this.cancel('HELICOPTER CANCELLED'); break; }
                if (this.walkedOff()) break;
                if (board && reach && this.free()) { this.arrive(); break; }
                const f = this.flight!;
                const seconds = (f.along[f.along.length - 1] - f.distance) / CRUISE + 8;
                const eta = seconds > 60 ? `${Math.ceil(seconds / 60)} MIN` : `${Math.ceil(seconds)} S`;
                this.setHint(`YOUR HELICOPTER IS ON ITS WAY · ${eta}${reach ? ' · E TO SKIP THE WAIT' : ''} · H TO CANCEL`);
                if (this.fly(dt)) {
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
                if (this.waited > GIVE_UP && !this.atStand()) { this.cancel('YOUR HELICOPTER COULD NOT WAIT ANY LONGER'); break; }
                const d = Math.hypot(player.x - this.position.x, player.z - this.position.z);
                if (!reach) {
                    this.setHint(this.atStand() ? "IT'S ON YOUR ROOF: UP THE STAIRS · H TO CANCEL" : 'YOUR HELICOPTER IS OUTSIDE · H TO CANCEL');
                } else if (d < DOOR && this.free()) {
                    if (this.rental) this.setHint(`YOUR HELICOPTER · PRESS E TO GET IN · H TO SEND IT HOME`);
                    else this.setHint(`HELICOPTER TO ${this.drop!.name.toUpperCase()} · PRESS E TO GET IN · H TO CANCEL`);
                    if (board) this.board();
                } else if (this.free()) {
                    // (no need to walk over: E gets you in from here)
                    this.setHint(`YOUR HELICOPTER IS WAITING ${Math.round(d)} M AWAY · E TO GET IN NOW · H TO CANCEL`);
                    if (board) this.board();
                } else {
                    this.setHint(`YOUR HELICOPTER IS WAITING ${Math.round(d)} M AWAY · H TO CANCEL`);
                }
                break;
            }
            case 'piloting':
                if (!player.riding || !player.inTaxi) { this.abandon(); break; }      // moved by the map, a restart...
                if (call && this.rescue.active) {
                    this.rescue.stop('RESCUE CALLED OFF · ANOTHER CREW IS ON ITS WAY');
                    this.drop = null;
                    setRideControls('rental');
                }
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
                    this.pinned = null;
                    this.homePin = null;
                    if (this.rescue.active) {
                        setRideControls('rescue');
                    } else if (this.rental) {
                        this.drop = null;           // (no pin: fly wherever you like)
                        setRideControls('rental');
                    } else {
                        setRideControls('pilot', `FLYING TO ${this.drop!.name}`);
                    }
                    break;
                }
                // (the pin moved on the map: there instead; taken away: you fly)
                const pin = this.mapPin();
                if (!this.pinned && this.homePin !== null && pin && `${pin.x},${pin.z}` !== this.homePin && !this.broke) {
                    this.toPin(pin);            // (a new pin on the way home: there instead)
                    setRideControls('heli', 'TO YOUR PIN');
                } else if (this.pinned && (!pin || pin.x !== this.pinned.x || pin.z !== this.pinned.z)) {
                    if (pin) this.toPin(pin);
                    else { this.handOver(); break; }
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
                const landed = this.spin >= 0.98 && this.fly(dt);
                this.sit();
                const left = f.along[f.along.length - 1] - f.distance;
                if (this.spin < 0.98) this.setHint('THE ROTOR IS SPINNING UP · HOLD ON');
                else if (this.rescue.active) this.setHint(`AUTOPILOT TO ${this.rescue.phase === 'toBase' ? 'THE HELIPORT' : 'THE PATIENT'} · ${(left / 1000).toFixed(1)} KM · G TO FLY IT YOURSELF`);
                else if (this.pinned) this.setHint(`AUTOPILOT TO YOUR PIN · ${(left / 1000).toFixed(1)} KM · E TO SKIP · G TO FLY IT YOURSELF`);
                else if (this.rental) this.setHint(`AUTOPILOT BACK TO ${this.standName()} · ${(left / 1000).toFixed(1)} KM · ${this.meter()}${this.broke ? '' : ' · G TO FLY IT YOURSELF'}`);
                else this.setHint(`AUTOPILOT TO ${this.drop!.name.toUpperCase()} · ${(left / 1000).toFixed(1)} KM · E TO SKIP · G TO FLY IT YOURSELF`);
                if (landed && this.rescue.active) {
                    // (there: you take over, hovering over the patient or landed at the base)
                    this.phase = 'piloting';
                    this.velocity.set(0, 0, 0);
                    this.yawRate = 0;
                    this.lastSpeed = 0;
                    setRideControls('rescue');
                } else if (landed && this.pinned) {
                    // (at your pin: get out, or fly on)
                    const hover = this.pinHover;
                    this.handOver();
                    showTrick(hover ? 'ABOVE YOUR PIN · TOO STEEP TO LAND HERE' : 'LANDED AT YOUR PIN · E TO GET OUT', 3);
                } else if (landed) this.getOut(!this.rental);
                break;
            }
            case 'dropping':
                // a moment on the snow, then it lifts off and flies home
                // (H calls it back for you)
                if (call && !racing && this.free()) { openHeli(); break; }
                this.waited += dt;
                if (this.waited > 5) {
                    // (already home: it just stops)
                    if (this.atStand()) {
                        this.phase = 'parked';
                    } else {
                        this.flight = this.plan(this.position, this.stand());
                        this.phase = 'returning';
                    }
                }
                break;
            case 'returning':
                if (call && !racing && this.free()) openHeli();
                if (this.phase === 'returning' && this.flight && this.fly(dt)) {
                    this.phase = 'parked';
                    // (already turned that way coming down: see move)
                    if (!this.upThere()) this.heading = this.stand().heading;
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
        const ground = this.floor(this.position.x, this.position.z, this.position.y);
        const onGround = this.position.y - ground < 0.35;
        if (this.rental) this.payRent(dt);
        const rescue = this.rescue.active;
        if (rescue && auto && ready) {
            // the autopilot: to the hover over the patient, or to the base
            if (this.rescue.hovering) showTrick('NO AUTOPILOT ON THE WINCH: HOLD THE HOVER YOURSELF', 2);
            else {
                const to = this.rescue.autoTarget(this.pad)!;
                this.flight = this.plan(this.position, to);
                this.flight.speed = Math.hypot(v.x, v.z);
                this.phase = 'flying';
                setRideControls('heli', to.hover ? 'RESCUE · TO THE PATIENT' : 'RESCUE · TO THE HELIPORT');
                return;
            }
        }
        if (this.rental && !rescue && ready && (auto || this.broke)) {
            // the autopilot flies you to your pin on the map, or else home
            // (and lands it at the heliport)
            const pin = this.broke ? null : this.mapPin();
            if (pin && Math.hypot(pin.x - this.position.x, pin.z - this.position.z) > AT_PIN) {
                this.toPin(pin);
                setRideControls('heli', 'TO YOUR PIN');
            } else this.homeward();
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
        if (ready && !this.rescue.frozen) {
            const push = (input.accelerate ? PILOT_FORWARD : 0) - (input.brake ? PILOT_BACK : 0);
            // (on the skids it only moves once it's off the snow)
            if (!onGround || input.jump) forward += push * dt;
            forward -= forward * PILOT_DRAG * dt;
            side -= side * Math.min(1, 2.5 * dt);
            // Q E: sideways (as with the cyclic stick), in the air
            if (!onGround) side += ((input.slideLeft ? 1 : 0) - (input.slideRight ? 1 : 0)) * PILOT_SLIDE * dt;
            if (rescue && !onGround) {
                // on a rescue, slow: it comes to a hover when you let go
                // (the pilot holding it there), and the wind pushes it about
                if (!input.accelerate && !input.brake && Math.abs(forward) < 15) forward -= forward * Math.min(1, HOVER_HOLD * dt);
                const w = this.rescue.wind(dt), c = Math.cos(h), s = Math.sin(h);
                forward += (w.x * fx + w.z * fz) * dt;
                side += (w.x * c - w.z * s) * dt;
            }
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
        const below = this.floor(p.x, p.z, p.y - Math.min(0, v.y * dt));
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
        // on a rescue, close to a steep slope: the rotor must stay clear of it
        if (rescue) {
            let top = -Infinity;
            for (let k = 0; k < 8; k++) {
                const a = k / 8 * Math.PI * 2;
                top = Math.max(top, g.surfaceHeight(p.x + Math.cos(a) * ROTOR_RADIUS, p.z + Math.sin(a) * ROTOR_RADIUS));
            }
            const lowest = top - ROTOR_HEIGHT + 1;
            this.slopeWarned = Math.max(0, this.slopeWarned - dt);
            if (p.y < lowest) {
                p.y = lowest;
                if (v.y < 0) v.y = 0;
                if (this.slopeWarned <= 0) { showTrick('TOO CLOSE TO THE SLOPE! THE ROTOR! CLIMB (SPACE)', 2); this.slopeWarned = 3; }
            }
        }
        // houses, trees and lift towers: never into them near the ground
        if (p.y - below < 15 && !this.aboveRoof(p)) {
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
        if (rescue) {
            if (!ready) { this.setHint('THE ROTOR IS SPINNING UP · HOLD ON'); return; }
            if (jump) showTrick('NOT ON A RESCUE!', 1.5);
            if (landed && exit) showTrick('FINISH THE RESCUE FIRST · H CALLS IT OFF', 2);
            const out = this.rescue.update(dt, { position: p, velocity: v, heading: this.heading, landed, pad: this.pad });
            const target = this.rescue.target(this.pad);
            this.drop = target ? { id: 'rescue', name: 'the rescue', x: target.x, z: target.z, y: target.y, heading: 0, vertical: 0 } : null;
            if (out.done) {
                this.drop = null;
                setRideControls('rental');
                this.setHint('');
            } else this.setHint(out.hint);
            return;
        }
        if (this.rental) {
            // V: out of the door in the wingsuit (high enough to fly)
            if (jump && !isOpen('wingsuit')) showTrick(lockedText('wingsuit'), 1.8);
            else if (jump && ready) {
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
                this.setHint(`${landed ? 'LANDED · E TO GET OUT' : `${Math.round(p.y)} M · ${high} M ABOVE THE GROUND${high >= JUMP_HEIGHT && isOpen('wingsuit') ? ' · V TO JUMP OUT IN THE WINGSUIT' : ''}`} · ${this.meter()} · G: ${this.pinAway() ? 'TO YOUR PIN' : 'FLY HOME'}`);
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
        return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} IN THE AIR`;
    }

    // Time in the air (your own helicopter: nothing to pay)
    private payRent(dt: number) {
        if (this.spin < 0.98) return;
        this.rentTime += dt;
    }

    // A pin on the map that you aren't already at?
    private pinAway(): boolean {
        const pin = this.mapPin();
        return !!pin && Math.hypot(pin.x - this.position.x, pin.z - this.position.z) > AT_PIN;
    }

    // The autopilot to your pin on the map: it lands on the nearest open,
    // level spot; where there's none, it hovers above the pin
    private toPin(pin: { x: number; z: number }) {
        const speed = this.flight?.speed ?? Math.hypot(this.velocity.x, this.velocity.z);
        const spot = this.landingNear(pin.x, pin.z, PIN_LANDING);
        this.pinHover = !spot;
        const to = spot ?? { x: pin.x, z: pin.z, y: this.ground.surfaceHeight(pin.x, pin.z) + PIN_HOVER };
        this.drop = { id: 'pin', name: 'your pin', x: to.x, z: to.z, y: to.y, heading: this.heading, vertical: 0 };
        this.pinned = { x: pin.x, z: pin.z };
        this.homePin = null;
        this.flight = this.plan(this.position, to);
        this.flight.speed = speed;
        this.phase = 'flying';
        this.autoWas = true;
    }

    // From the autopilot to you, where it is now
    private handOver() {
        const h = this.heading * Math.PI / 180, speed = this.flight?.speed ?? 0;
        this.velocity.set(Math.sin(h), 0, Math.cos(h)).mulScalar(speed);
        this.flight = null;
        this.pinned = null;
        this.drop = null;
        this.yawRate = 0;
        this.lastSpeed = speed;
        this.skipWas = true;
        this.phase = 'piloting';
        setRideControls('rental');
    }

    // The autopilot home (to the heliport, or your roof), landing it there
    private homeward() {
        const v = this.velocity;
        const pin = this.mapPin();
        this.homePin = pin ? `${pin.x},${pin.z}` : '';
        const s = this.stand();
        this.drop = { id: 'heliport', name: this.standName().toLowerCase(), x: s.x, z: s.z, y: s.y, heading: s.heading, vertical: 0 };
        this.flight = this.plan(this.position, s);
        this.flight.speed = Math.hypot(v.x, v.z);
        this.phase = 'flying';
        this.autoWas = true;
        setRideControls('heli', `BACK TO ${this.standName()}`);
    }

    // Landed on your roof?
    private onDeck(): boolean {
        const p = this.position, roof = roofPad();
        return !!roof && this.overDeck(p.x, p.z) > 0 && Math.abs(p.y - roof.y) < 0.5;
    }

    private tooSteep(x: number, z: number): boolean {
        if (this.onDeck()) return false;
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
        // (on a rescue: gone once you're over the patient, where it's in the way)
        const show = (this.phase === 'piloting' || this.phase === 'flying') && !!this.drop && !this.pinned && !(this.drop.id === 'rescue' && this.rescue.close);
        this.pin.enabled = show;
        if (!show) return;
        const d = this.drop!;
        const cam = this.position;
        // (bigger far away, so it's always easy to see)
        const far = Math.hypot(d.x - cam.x, d.z - cam.z, d.y - cam.y);
        const scale = d.id === 'rescue' ? Math.min(2.5, Math.max(0.8, far / 400)) : Math.max(1.5, far / 180);
        for (const child of this.pin.children) if (child.name.startsWith('ring ')) child.enabled = child.name === `ring ${d.id}`;
        const head = this.pin.findByName('Pin head')!;
        head.setPosition(d.x, d.y + PIN_HEIGHT * Math.min(scale, 3), d.z);
        head.setLocalScale(scale, scale, scale);
        head.setEulerAngles(0, (performance.now() / 20) % 360, 0);
    }

    // ---------- FLYING ----------

    // The way there: up, level, down. It climbs once, to a good way above
    // the highest mountain between here and there, and stays up there: over
    // a valley it flies straight on, it doesn't sink into it and climb out
    // again. Only near the end it comes down, and the last metres straight
    // down. (Climbing and coming down as it flies on; close to the ground at
    // either end straight up and straight down)
    private plan(from: pc.Vec3, to: { x: number; z: number; y: number }): Flight {
        // (your roof stands well above the ground round it)
        const roof = roofPad();
        const high = (x: number, z: number) => Math.max(this.ground.surfaceHeight(x, z), roof && Math.hypot(x - roof.x, z - roof.z) < 45 ? roof.y : -Infinity);
        const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz);
        const count = Math.max(2, Math.ceil(length / 40) + 1);
        const ground: number[] = [];
        for (let i = 0; i < count; i++) {
            const t = i / (count - 1);
            const x = from.x + dx * t, z = from.z + dz * t;
            // (the highest ground a little to either side too)
            let h = high(x, z);
            for (const side of [-30, 30]) h = Math.max(h, high(x - dz / (length || 1) * side, z + dx / (length || 1) * side));
            ground.push(h);
        }
        // (called while it's in the air already: on from the height it's at)
        const flying = from.y > this.floor(from.x, from.z, from.y) + HOVER;
        const fromY = flying ? from.y : from.y + HOVER, toY = to.y + HOVER;
        // how high it must be at each point, clear of the mountains (less
        // near the ends, where it takes off and lands)
        const far = (i: number) => Math.min(i, count - 1 - i) * length / (count - 1);
        const least = ground.map((_, i) => {
            const window = Math.min(8, i, count - 1 - i);
            let top = ground[i];
            for (let j = -window; j <= window; j++) top = Math.max(top, ground[i + j]);
            return top + Math.min(CLEARANCE, 20 + far(i) * 0.4);
        });
        least[0] = Math.max(ground[0] + 20, fromY);
        least[count - 1] = Math.max(ground[count - 1] + 20, toY);
        const level = Math.max(...least);
        const wanted = least.map((h, i) => {
            const t = i / (count - 1) * length;
            return Math.max(h, Math.min(level, least[0] + t * SLANT, least[count - 1] + (length - t) * SLANT));
        });
        // (never down and up again: a line drawn tight over all of it)
        let alt = overTheTop(wanted);
        // rounded where it levels out and where it starts down
        for (let pass = 0; pass < 8; pass++) {
            const next = alt.slice();
            for (let i = 1; i < count - 1; i++) next[i] = Math.max((alt[i - 1] + alt[i] + alt[i + 1]) / 3, ground[i] + Math.min(80, 15 + far(i) * 0.3));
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
        const s = this.stand();
        return { points, along, distance: 0, speed: 0, heading: to.x === s.x && to.z === s.z ? s.heading : null };
    }

    // Along the flight; true when it has landed at the end
    private fly(dt: number): boolean {
        const f = this.flight!;
        const total = f.along[f.along.length - 1];
        // which piece it's on: going straight up or down near the ground is slow
        let i = 1;
        while (i < f.along.length - 1 && f.along[i] < f.distance) i++;
        const a = f.points[i - 1], b = f.points[i];
        const vertical = Math.abs(b.y - a.y) > 0.9 * (f.along[i] - f.along[i - 1]);
        const left = total - f.distance;
        let top = vertical ? CLIMB : CRUISE;
        // slowing down in time for the end of the flight (and its last,
        // slow, straight-down piece)
        top = Math.min(top, Math.sqrt(2 * ACCELERATION * Math.max(0, left - HOVER)) + CLIMB);
        // (the last metres: gently onto its skids)
        if (vertical && i === f.along.length - 1) top = Math.min(top, 1 + left * 0.9);
        f.speed = f.speed < top ? Math.min(top, f.speed + ACCELERATION * dt) : top;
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
        const across = Math.hypot(hx, hz) > 1, landing = f.heading !== null && i === f.along.length - 1;
        if ((across || landing) && dt > 0) {
            const want = across ? Math.atan2(hx, hz) * 180 / Math.PI : f.heading!;
            const diff = (((want - this.heading) % 360 + 540) % 360) - 180;
            const most = across ? 45 : 75;
            const step = Math.max(-most * dt, Math.min(most * dt, diff * Math.min(1, (across ? 2 : 5) * dt)));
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

    // Up to the door and in: skis off first (they go in the basket outside),
    // then in. From your roof (or a home) with a short fade
    private board() {
        if (!player.indoors) {
            if (player.sledding || player.gearChange) return;
            if (player.onFoot || player.gearScattered) { this.getIn(); return; }
            if (player.speed > 3) { showTrick('STOP FIRST TO GET IN', 1.4); return; }
            player.speed = 0;
            player.heading += player.landedRotation;
            player.landedRotation = 0;
            player.carvingLean = 0;
            player.jumpCharge = 0;
            player.gearChange = 'off';
            player.gearProgress = 0;
            this.skisOff = true;
            this.setHint('SKIS OFF, THEN IN');
            return;
        }
        this.stepping = this.leaveHome(() => { this.stepping = false; this.getIn(); });
        if (this.stepping) this.setHint('');
    }

    private getIn() {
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
            this.broke = false;
            setRideControls('rental');
            if (this.rescueCall) {
                this.rescueCall = false;
                const problem = this.rescue.start(this.position.x, this.position.z);
                if (problem) showTrick(problem.toUpperCase(), 3);
                else setRideControls('rescue');
            }
        } else {
            setRideControls('pilot', `FLYING TO ${drop!.name}`);
        }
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

    // Out beside the helicopter, on foot, your skis on your shoulder, facing
    // down the slope (F puts them on, as everywhere)
    private getOut(atDrop = true) {
        if (this.onDeck() && this.stepOntoRoof()) return;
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
        placePlayer(x, z, heading, true);
        const snow = !noSnowAt(x, z) && Math.hypot(x - this.pad.x, z - this.pad.z) > 40;
        player.inHeli = false;
        skier.enabled = true;
        stowSkis(false);
        snapCamera();
        this.velocity.set(0, 0, 0);
        this.pitch = this.roll = 0;
        this.place();
        if (this.rental) {
            showTrick(snow ? 'OUT OF THE HELICOPTER · F TO PUT YOUR SKIS ON' : 'OUT OF THE HELICOPTER', 4);
            this.rental = false;
            this.homePin = null;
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

    // Landed on your roof: out beside it, on foot, at home
    private stepOntoRoof(): boolean {
        const p = this.position, h = this.heading * Math.PI / 180;
        // (out of the door with the more deck beside it)
        const beside = (s: number) => ({ x: p.x + Math.cos(h) * 2.3 * s + Math.sin(h) * 0.8, z: p.z - Math.sin(h) * 2.3 * s + Math.cos(h) * 0.8 });
        const [a, c] = [beside(1), beside(-1)];
        const at = this.overDeck(a.x, a.z) >= this.overDeck(c.x, c.z) ? a : c;
        const heading = roofPad()!.roof!.heading;
        const meter = this.meter();
        this.stepping = roofPad()!.roof!.stepOut(at.x, at.z, heading, () => {
            this.stepping = false;
            placePlayer(at.x, at.z, heading, true);
            player.inHeli = false;
            skier.enabled = true;
            stowSkis(false);
            showTrick(`HOME · ${meter} IN ALL`, 4);
        });
        if (!this.stepping) return false;
        this.velocity.set(0, 0, 0);
        this.pitch = this.roll = 0;
        this.place();
        this.rental = false;
        this.homePin = null;
        this.drop = null;
        this.run = null;
        this.phase = 'dropping';
        this.waited = 0;
        this.setHint('');
        return true;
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
        this.flight = this.plan(this.position, this.stand());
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
        this.rescueCall = false;
        this.pinned = null;
        this.homePin = null;
        this.pickup = null;
        this.drop = null;
        this.rental = false;
        // (back home, if it had left)
        if (!this.atStand()) {
            this.flight = this.plan(this.position, this.stand());
            this.phase = 'returning';
        } else {
            this.phase = 'parked';
        }
        this.setHint('');
    }

    // Taken out of the flight by something else (the map's teleport, a restart)
    private abandon() {
        if (this.rescue.active) this.rescue.stop('RESCUE CALLED OFF · ANOTHER CREW IS ON ITS WAY');
        player.inHeli = false;
        player.inTaxi = false;
        skier.enabled = true;
        stowSkis(false);
        this.cancel('');
    }
}

// The lowest line over all these heights (evenly spaced) that only ever
// bends downwards: like a string pulled tight over them
function overTheTop(heights: number[]): number[] {
    const posts: number[] = [];
    heights.forEach((h, i) => {
        while (posts.length > 1) {
            const a = posts[posts.length - 2], b = posts[posts.length - 1];
            if ((heights[b] - heights[a]) * (i - a) > (h - heights[a]) * (b - a)) break;
            posts.pop();
        }
        posts.push(i);
    });
    const out = heights.slice();
    for (let k = 1; k < posts.length; k++) {
        const a = posts[k - 1], b = posts[k];
        for (let i = a; i <= b; i++) out[i] = heights[a] + (heights[b] - heights[a]) * (i - a) / (b - a);
    }
    return out;
}

// The pin over a heli drop: a big orange map pin floating above it
function createPin(): pc.Entity {
    const root = new pc.Entity('Heli pin');
    const head = createPinModel('Pin head', [255, 120, 20]);
    head.reparent(root);
    head.enabled = true;
    root.enabled = false;
    app.root.addChild(root);
    return root;
}

// A map pin standing on its tip: a ball with a white dot. Drawn without
// shading or haze, so it stands out from far away
function createPinModel(name: string, colour: [number, number, number]): pc.Entity {
    const material = new pc.StandardMaterial();
    material.useLighting = false;
    material.diffuse = new pc.Color(0, 0, 0);
    material.emissive = new pc.Color(1, 1, 1);
    material.emissiveVertexColor = true;
    material.useFog = false;
    material.update();
    const b = new MeshBuilder();
    b.addEllipsoid([0, 7, 0], [4, 4, 4], { sides: 18, stacks: 10, color: colour });
    b.addEllipsoid([0, 7, 0], [1.7, 1.7, 4.15], { sides: 12, stacks: 6, color: [255, 255, 255] });
    b.addLoft([[0.01, 0], [1.2, 2], [3.3, 5.2], [0.01, 7]].map(([r, y]) => ({ x: 0, y, z: 0, w: r, d: r })), { sides: 18, color: () => colour });
    const pin = new pc.Entity(name);
    pin.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)], castShadows: false });
    pin.enabled = false;
    app.root.addChild(pin);
    return pin;
}
