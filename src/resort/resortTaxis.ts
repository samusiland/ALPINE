import { cameraEntity } from '../engine';
import { player } from '../player';
import { readInput } from '../input';
import { isMenuOpen, openTaxi } from '../menu';
import { showHint, showTrick, setRideControls } from '../hud';
import { skier, stowSkis } from '../skier';
import { snapCamera } from '../camera';
import { career, formatChf, spend } from '../career';
import { allProperties, ownsProperty } from '../properties';
import { registerTaxis, taxiFare, type TaxiRow } from '../taxi';
import { findTreeCollision } from '../world/obstacles';
import { RoadGraph, type RoadSpot } from './roadGraph.ts';
import type { ResortGround } from './resortGround.ts';
import type { VillageTraffic, Vehicle } from './villageTraffic.ts';
import type { Way } from './villagePeople.ts';
import type { Place } from './villageData.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// CALLING A TAXI
// T on a street in the village: the taxi page opens (see taxi.ts). Pick
// where to go; the nearest free taxi drives to the street beside you and
// waits (E skips the wait: it's there at once). Walk up to it and press E: you pay and get in, and it drives
// you there along the streets. At the end you step out on the kerb.
// --------------------------------------------------

const PICKUP_REACH = 60;            // metres to the nearest taxi road
const DESTINATION_REACH = 150;      // a place further than this from any taxi road can't be driven to
const SHORTEST_RIDE = 80;           // metres: closer than this, walk
const FAR = 450;                    // metres by road: further than this, a taxi comes from closer by
const DOOR = 10;                    // metres from the taxi to get in
const GIVE_UP = 150;                // seconds the taxi waits for you
const WALKED_OFF = 220;             // metres from where you called it: cancelled
const HURRY = 3;                    // how much faster W makes the ride

type Phase = 'idle' | 'coming' | 'waiting' | 'riding';

interface Destination { id: string; name: string; group: string; spot: RoadSpot }

const GROUPS = ['YOUR PROPERTIES', 'TRAINS & LIFTS', 'HOTELS', 'SIGHTS', 'SKI SHOPS'];

// Plainer names for the stations' map names
const STATION_NAMES: Record<string, string> = {
    'Zermatt': 'Zermatt railway station',
    'Zermatt GGB': 'Gornergrat railway',
    'Sunneggabahn Talstation': 'Sunnegga funicular'
};

const FAMOUS_HOTELS = /zermatterhof|mont cervin palace|monte rosa|schweizerhof|omnia|beau site|hotel post/i;

export class ResortTaxis {
    private readonly ground: ResortGround;
    private readonly traffic: VillageTraffic;
    private readonly graph: RoadGraph;
    private readonly places: Destination[] = [];
    private phase: Phase = 'idle';
    private taxi: Vehicle | null = null;
    private generation = 0;
    private pickup: RoadSpot | null = null;
    private trip: { name: string; spot: RoadSpot; route: Way; fare: number } | null = null;
    private waited = 0;
    private hint = '';
    private call = false;
    private boardWas = false;
    private skipWas = false;

    constructor(ground: ResortGround, traffic: VillageTraffic, places: Place[], middle: Point) {
        this.ground = ground;
        this.traffic = traffic;
        this.graph = new RoadGraph(traffic.ways);
        const add = (id: string, name: string, group: string, x: number, z: number) => {
            if (Math.hypot(x - middle[0], z - middle[1]) > 1600) return;
            // (one stop for places right next to each other, e.g. two lifts from one station)
            if (this.places.some(p => p.group === group && Math.hypot(p.spot.x - x, p.spot.z - z) < 60 && group !== 'SKI SHOPS')) return;
            const spot = this.graph.nearest(x, z, DESTINATION_REACH);
            if (spot) this.places.push({ id, name, group, spot });
        };
        // (the village's stations, not the stops up the mountain)
        for (const stop of ground.resort.railStops ?? []) {
            if (!STATION_NAMES[stop.name]) continue;
            add(`rail ${stop.name}`, STATION_NAMES[stop.name], 'TRAINS & LIFTS', stop.point[0], stop.point[1]);
        }
        // (the funicular is already there as a railway station; gondolas
        // before cable cars that leave from the same station)
        const lifts = ground.resort.lifts.filter(l => ['gondola', 'cable_car', 'chair_lift', 'mixed_lift'].includes(l.type) && l.name);
        lifts.sort((a, b) => Number(b.type === 'gondola') - Number(a.type === 'gondola'));
        for (const lift of lifts) {
            const [x, z] = lift.points[0];
            add(`lift ${lift.id}`, `${lift.name.replace(/\s+\d+$/, '')} (valley station)`, 'TRAINS & LIFTS', x, z);
        }
        for (const place of places) {
            if (!place.name) continue;
            if (place.kind === 'hotel' && FAMOUS_HOTELS.test(place.name)) add(`hotel ${place.name}`, place.name, 'HOTELS', place.point[0], place.point[1]);
            if (place.kind === 'museum') add(`sight ${place.name}`, place.name, 'SIGHTS', place.point[0], place.point[1]);
            if (place.kind === 'sports') add(`shop ${place.name} ${place.point.join()}`, place.name, 'SKI SHOPS', place.point[0], place.point[1]);
        }
        registerTaxis({ rows: () => this.rows(), book: id => this.book(id) });
        window.addEventListener('keydown', event => {
            if (event.key.toLowerCase() === 't' && !event.repeat && !isMenuOpen()) this.call = true;
        });
        console.log(`ALPINE: taxis can go to ${this.places.length} places (${this.graph.nodes.length} road crossings)`);
    }

    // For the map: every taxi, and which one is yours
    mapTaxis() {
        return this.traffic.taxis.map(v => ({ x: v.x, z: v.z, heading: v.heading, yours: v === this.taxi }));
    }

    // ---------- THE TAXI PAGE ----------

    // Your properties (bought since the game started) as places to go
    private destinations(): Destination[] {
        const list = [...this.places];
        for (const property of allProperties()) {
            if (!ownsProperty(property.id)) continue;
            const spot = this.graph.nearest(property.x, property.z, DESTINATION_REACH);
            if (spot) list.push({ id: `home ${property.id}`, name: property.name, group: 'YOUR PROPERTIES', spot });
        }
        return list;
    }

    private rows(): { rows: TaxiRow[]; problem: string } {
        if (this.phase !== 'idle') return { rows: [], problem: 'You already have a taxi.' };
        if (!this.traffic.taxis.length) return { rows: [], problem: 'No taxis are running: set "Other skiers" in the menu to more than NONE.' };
        const pickup = this.graph.nearest(player.x, player.z, PICKUP_REACH);
        if (!pickup) return { rows: [], problem: 'Walk to a street in the village to call a taxi.' };
        this.pickup = pickup;
        const search = this.graph.search(pickup);
        const rows: TaxiRow[] = [];
        for (const d of this.destinations()) {
            const metres = this.graph.costTo(search, d.spot);
            if (!Number.isFinite(metres) || metres < SHORTEST_RIDE) continue;
            rows.push({ id: d.id, name: d.name, group: d.group, metres, fare: taxiFare(metres) });
        }
        rows.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.metres - b.metres);
        return { rows, problem: rows.length ? '' : 'There is nowhere to drive to from here.' };
    }

    private book(id: string): string {
        const destination = this.destinations().find(d => d.id === id);
        const pickup = this.pickup;
        if (!destination || !pickup || this.phase !== 'idle') return 'That ride is not possible from here.';
        const route = this.graph.route(pickup, destination.spot);
        if (!route) return 'There is no road there from here.';
        const fare = taxiFare(route.length);
        if (career.chf < fare) return `This ride costs ${formatChf(fare)}: you have ${formatChf(career.chf)}.`;
        const taxi = this.dispatch(pickup);
        if (!taxi) return 'No taxi is free right now. Try again in a moment.';
        this.trip = { name: destination.name, spot: destination.spot, route, fare };
        showTrick('TAXI ON ITS WAY', 2);
        return '';
    }

    // ---------- SENDING A TAXI ----------

    // The free taxi nearest by road comes to the pickup (if they are all
    // far away, one appears closer, where you can't see it happen)
    private dispatch(pickup: RoadSpot): Vehicle | null {
        const free = this.traffic.taxis.filter(v => !v.hired && !v.route);
        if (!free.length) return null;
        const search = this.graph.search(pickup);
        let taxi = free[0], best = Infinity;
        for (const v of free) {
            const cost = this.graph.costTo(search, v);
            if (cost < best) { best = cost; taxi = v; }
        }
        if (best > FAR) {
            const camera = cameraEntity.getPosition();
            const lookX = player.x - camera.x, lookZ = player.z - camera.z;
            const spots = this.graph.nodes.filter((node, i) => {
                const c = search.cost[i];
                if (c < 150 || c > 350) return false;
                const dx = node.x - camera.x, dz = node.z - camera.z;
                return Math.hypot(dx, dz) > 160 || dx * lookX + dz * lookZ < 0;
            });
            if (spots.length) {
                const spot = spots[Math.floor(Math.random() * spots.length)].spot;
                // (the free taxi furthest from you: certainly out of sight)
                taxi = free.reduce((a, b) => Math.hypot(a.x - camera.x, a.z - camera.z) > Math.hypot(b.x - camera.x, b.z - camera.z) ? a : b);
                this.traffic.moveTo(taxi, spot.way, spot.distance);
            }
        }
        const from = this.graph.spotAt(taxi.way, taxi.distance);
        const route = this.graph.route(from, pickup, taxi.forward);
        if (!route) return null;
        taxi.hired = true;
        this.taxi = taxi;
        this.generation = this.traffic.generation;
        this.phase = 'coming';
        this.traffic.follow(taxi, route, () => this.arrived());
        return taxi;
    }

    private arrived() {
        if (!this.taxi) return;
        if (this.phase === 'coming') {
            this.phase = 'waiting';
            this.taxi.hold = true;
            this.waited = 0;
            showTrick('YOUR TAXI IS HERE', 2);
        } else if (this.phase === 'riding') {
            this.getOut();
        }
    }

    // ---------- EVERY FRAME ----------

    // (before the traffic moves)
    update(dt: number, racing: boolean) {
        const input = readInput();
        const board = input.board && !this.boardWas;
        this.boardWas = input.board;
        const call = this.call;
        this.call = false;

        // the taxis were built again (the menu's slider): yours is gone
        if (this.taxi && this.traffic.generation !== this.generation) {
            if (this.phase === 'riding') this.stepOut(player.x, player.z, player.heading * Math.PI / 180);
            this.reset();
        }

        if (this.phase === 'idle') {
            if (call && !racing) this.offer();
            this.setHint('');
            return;
        }
        const taxi = this.taxi!;
        if (this.phase === 'riding') {
            this.ride(dt, input.accelerate, input.board);
            return;
        }
        if (call) {
            this.cancel('TAXI CANCELLED');
            return;
        }
        const pickup = this.pickup!;
        if (Math.hypot(player.x - pickup.x, player.z - pickup.z) > WALKED_OFF) {
            this.cancel('YOU WALKED AWAY · TAXI CANCELLED');
            return;
        }
        if (this.phase === 'coming') {
            // E: no waiting, it's at the kerb now (it arrives next frame)
            if (board && dt > 0) {
                this.traffic.jumpTo(taxi, Math.max(taxi.distance, taxi.route!.length - 3));
                this.boardWas = true;       // (the same E doesn't get you in as well)
                return;
            }
            const seconds = (taxi.route!.length - taxi.distance) / taxi.cruise;
            const eta = seconds > 60 ? `${Math.ceil(seconds / 60)} MIN` : `${Math.max(1, Math.ceil(seconds))} S`;
            this.setHint(`YOUR TAXI IS ON ITS WAY · ${eta} · E TO SKIP THE WAIT · T TO CANCEL`);
            return;
        }
        // waiting at the kerb
        this.waited += dt;
        if (this.waited > GIVE_UP) {
            this.cancel('YOUR TAXI COULD NOT WAIT ANY LONGER');
            return;
        }
        const d = Math.hypot(player.x - taxi.x, player.z - taxi.z);
        const free = !player.riding && !player.onCarpet && player.towed < 0 && !player.airborne && !player.gliding && player.crashTimer <= 0;
        if (d < DOOR && free) {
            this.setHint(`YOUR TAXI TO ${this.trip!.name.toUpperCase()} · ${formatChf(this.trip!.fare)} · PRESS E TO GET IN · T TO CANCEL`);
            if (board) this.getIn();
        } else {
            this.setHint(`YOUR TAXI IS WAITING ${Math.round(d)} M AWAY · T TO CANCEL`);
        }
    }

    private setHint(text: string) {
        if (text !== this.hint) { this.hint = text; showHint(text); }
    }

    // T: the taxi page (if you're by a street and free to go)
    private offer() {
        const free = !player.riding && !player.onCarpet && player.towed < 0 && !player.airborne && !player.gliding && player.crashTimer <= 0;
        if (!free) return;
        if (!this.graph.nearest(player.x, player.z, PICKUP_REACH)) {
            showTrick('NO TAXIS HERE · WALK TO A STREET IN THE VILLAGE', 3);
            return;
        }
        openTaxi();
    }

    private getIn() {
        const taxi = this.taxi!, trip = this.trip!;
        if (!spend(trip.fare)) {
            this.cancel(`YOU CAN'T PAY THE ${formatChf(trip.fare)} FARE`);
            return;
        }
        this.phase = 'riding';
        this.skipWas = true;            // (the E that got you in doesn't skip the ride)
        taxi.passenger = true;
        this.traffic.follow(taxi, trip.route, () => this.arrived());
        player.riding = true;
        player.inTaxi = true;
        player.speed = 0;
        player.airborne = false;
        skier.enabled = false;
        stowSkis(true);
        setRideControls('taxi', `TAXI TO ${trip.name}`);
        showTrick(`PAID ${formatChf(trip.fare)}`, 2);
    }

    private ride(dt: number, hurry: boolean, skip: boolean) {
        const taxi = this.taxi!, trip = this.trip!;
        const skipPressed = skip && !this.skipWas;
        this.skipWas = skip;
        // moved by something else (the map, a restart): out of the taxi
        if (!player.riding || !player.inTaxi) {
            this.finish();
            return;
        }
        taxi.hurry = hurry ? HURRY : 1;
        if (skipPressed && dt > 0) {
            this.traffic.jumpTo(taxi, Math.max(taxi.distance, trip.route.length - 3));
            snapCamera();
        }
        this.sit();
        const left = trip.route.length - taxi.distance;
        const far = left >= 1000 ? `${(left / 1000).toFixed(1)} KM` : `${Math.round(left / 10) * 10} M`;
        this.setHint(`TAXI TO ${trip.name.toUpperCase()} · ${far} TO GO · HOLD W TO HURRY · E TO SKIP`);
    }

    // You, on the back seat (not drawn: you're behind the dark windows)
    private sit() {
        const taxi = this.taxi!;
        player.x = taxi.x;
        player.z = taxi.z;
        player.y = this.ground.drawnHeight(taxi.x, taxi.z) + 0.4;
        player.heading = taxi.heading * 180 / Math.PI;
        player.speed = 0;
    }

    // There: out on the kerb, on the right
    private getOut() {
        const taxi = this.taxi!, trip = this.trip!;
        const right = taxi.halfWidth + 1.1;
        this.stepOut(taxi.x - Math.cos(taxi.heading) * right, taxi.z + Math.sin(taxi.heading) * right, taxi.heading);
        showTrick(trip.name.toUpperCase(), 3);
        this.traffic.release(taxi, trip.spot.way, trip.spot.distance, 4);
        this.reset();
    }

    private stepOut(x: number, z: number, heading: number) {
        // (not inside a wall or a lamp post)
        if (findTreeCollision(x, z, 0.6)) {
            search: for (let ring = 1; ring <= 20; ring += 1) {
                for (let k = 0; k < 16; k++) {
                    const a = k / 16 * Math.PI * 2;
                    if (!findTreeCollision(x + Math.cos(a) * ring, z + Math.sin(a) * ring, 0.6)) {
                        x += Math.cos(a) * ring;
                        z += Math.sin(a) * ring;
                        break search;
                    }
                }
            }
        }
        player.x = x;
        player.z = z;
        player.y = this.ground.surfaceHeight(x, z);
        player.heading = heading * 180 / Math.PI;
        player.riding = false;
        player.inTaxi = false;
        player.speed = 0;
        player.airborne = false;
        player.verticalVelocity = 0;
        player.groundVerticalSpeed = 0;
        player.crashTimer = 0;
        this.finish();
        snapCamera();
    }

    // Back to normal: you're drawn again, skis back where they were
    private finish() {
        skier.enabled = true;
        stowSkis(false);
        player.inTaxi = false;
        if (this.phase === 'riding' && this.taxi) this.letGo(this.taxi);
        this.reset();
    }

    private cancel(message: string) {
        if (this.taxi) this.letGo(this.taxi);
        showTrick(message, 3);
        this.reset();
    }

    // The taxi goes back to driving round the village from where it is
    private letGo(taxi: Vehicle) {
        if (this.traffic.generation !== this.generation) return;
        const spot = this.graph.nearest(taxi.x, taxi.z) ?? this.graph.spotAt(0, 0);
        this.traffic.release(taxi, spot.way, spot.distance);
    }

    private reset() {
        this.phase = 'idle';
        this.taxi = null;
        this.trip = null;
        this.pickup = null;
        this.setHint('');
    }
}
