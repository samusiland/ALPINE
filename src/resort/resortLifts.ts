// --------------------------------------------------
// THE REAL CHAIRLIFTS AND T-BARS
//
// Every chairlift, T-bar and platter lift from the map data, built where
// it really is: the stations at both ends and the towers where the map
// has them. They all run, and you can ride them:
//
//   - ski to the bottom station (a sign at the bottom of the screen
//     tells you when you are close enough) and press E
//   - CHAIRLIFT: wait for the chair, sit down and ride up (hold W to
//     speed up, E to skip the ride)
//   - T-BAR / PLATTER: the bar comes round behind you and pulls you up
//     the track on your skis
//
// How a lift is laid out:
//   - the line from the bottom to the top station is straight (real
//     ones are), with the towers on it
//   - a steel rope loop runs up on one side and down on the other,
//     turning round a big wheel ("bullwheel") in each station
//   - the rope sags a little between towers. Where the ground bulges
//     up between two towers, the towers are made taller until the chairs
//     clear the snow (the map says where towers are, not how tall)
//
// The chairs and bars are one mesh drawn many times ("instancing"), so a
// lift with 80 chairs costs the same as one with 1.
// --------------------------------------------------

import { drawOnlyWhenSeen } from './drawDistance.ts';
import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { liftMaterial, ropeMaterial, makeMaterial } from '../materials';
import { createNetTexture, createBeltTexture } from '../liftTextures';
import { addObstacle } from '../world/obstacles';
import { addSolid } from './houseWalls.ts';
import { planStations, type Moves, type StationDoor } from './liftStations.ts';
import { slopeAlong } from '../world/ground';
import { player } from '../player';
import { stowSkis } from '../skier';
import { showHint, showTrick, setFade, setRideControls } from '../hud';
import { playGateBeep } from '../audio';
import { snapCamera } from '../camera';
import type { PlayerInput } from '../input';
import type { ResortGround } from './resortGround.ts';
import type { Lift } from './types.ts';
import { inItaly } from './border.ts';
import { buyInternational, hasInternational, INTERNATIONAL_PRICE } from '../liftPass';
import { formatChf } from '../career';
import { settings } from '../settings';
import { peopleMaterial } from './people.ts';
import { buildSeated, seatedY, ADULT_OUTFITS, OUTFITS, type Seat } from './resortSkiers.ts';
import { liftHours, isOpen, closedHint, slopeCrowd, type Hours } from './liftHours.ts';
import { clockMinutes, TIME_SPEEDS } from '../dayClock';

// ---------- MEASUREMENTS ----------

const CHAIR_GAUGE = 5.2;            // metres between the up and down rope
const TBAR_GAUGE = 3.2;
const HANGER_LENGTH = 2.4;          // rope down to the seat
const STATION_ROPE_HEIGHT = 2.95;   // rope above the snow in a station (seat at knee height)
const TBAR_STATION_HEIGHT = 4.2;    // T-bar cable above the snow at the stations
const CHAIR_TOWER_HEIGHT = 10;      // usual height of a tower (raised where needed)
const TBAR_TOWER_HEIGHT = 6;
const CHAIR_CLEARANCE = 5.6;        // rope at least this high over the snow (seats ~3 m up)
const TBAR_CLEARANCE = 3.4;
const MAX_TOWER_HEIGHT = 35;
const MAX_CHAIR_SPAN = 320;         // longer gaps between towers get an extra tower
const MAX_TBAR_SPAN = 160;
const SAG = 0.02;                   // rope sag: this share of the span
const STATION_LENGTH = 8;           // level rope through a chairlift or drag lift station
const CHAIR_SPEED = 5;              // metres per second
const TBAR_SPEED = 3;
const TBAR_SPACING = 14;            // metres of cable between bars
const FAST_FORWARD = 10;            // ride speed-up while holding W
export const QUEUE_HURRY = 3;       // ...and of the queue, waiting in it

const CHAIR_LOAD_AT = 6;            // metres from the bottom wheel: where the chair picks you up
const TBAR_LOAD_AT = 3;             // ...and where the T-bar does
const CHAIR_UNLOAD = 3;             // metres before the top wheel: off the chair
const TBAR_UNLOAD = 8;              // metres before the top wheel: let go of the bar
const BOARDING_DISTANCE = 9;        // how close to the loading spot you must be

const GONDOLA_ROPE_HEIGHT = 3.35;   // rope above the station floor (cabin floor just above it)
const GONDOLA_SPACING = 60;         // metres of rope between cabins
const TRAM_ROPE_HEIGHT = 6.4;
const TRAM_STOP = 10;               // where a cable car cabin stops in the station
const TRAM_SPEED = 8;               // average speed of a cable car trip (m/s)
const TRAM_DWELL = 12;              // seconds a cabin waits in the station
const DOOR_HALF = 1.6;              // half the width of a station's doorway
const DOOR_HEIGHT = 2.7;

// The access area at a chairlift's bottom station (as on the classic
// mountain): a funnel of orange safety netting, access gates, and a
// moving carpet that carries you to the loading line just in time for
// your chair
const CARPET_WIDTH = 1.7;
const CARPET_SPEED = 1.0;           // m/s when no chair is due
const CARPET_MAX_SPEED = 2.0;
const CARPET_HEIGHT = 0.07;
const NET_HEIGHT = 1.3;
const NET_POST_SPACING = 3;
const GATE_GAP = 1.6;               // gates: this far from the carpet's middle
const GATE_LANE = 1.1;              // gates: one lane per person in a queue's row (liftQueues.ts SIDE_GAP)
const GATE_LANES = 3;
const GATE_POST_HALF = 0.21;        // half a gate post's length along the row
const GATE_DOOR = GATE_LANE - 2 * GATE_POST_HALF - 0.04;
const WALK_IN_SPEED = 1.4;          // m/s through the gate onto the carpet
const POST: RGB = [40, 42, 46];
const SIGN_BLUE: RGB = [24, 70, 150];
const GREEN_LIGHT: RGB = [60, 230, 90];

interface Access {
    line: LiftLine;
    loadAlong: number;              // where the chair picks you up (along the line)
    loadOut: number;                // ...and how far out to the side
    carpetStart: number;
    carpetEnd: number;
    gateOut: number;
    lanes: number[];                // the gates' lanes: their middles (along)
    doors: GateDoor[];              // the swinging door in each lane
}

// A gate's door: hinged on the post below its lane, it swings in
// towards the carpet when the gate reads a pass
interface GateDoor {
    entity: pc.Entity;
    hinge: number;                  // along, where it's hinged
    open: number;                   // 0 shut .. 1 open
    hold: number;                   // seconds it stays open
    shutYaw: number;
    openYaw: number;
}

// What resortLifts needs from the queues (liftQueues.ts)
export interface QueueLink {
    rows(line: LiftLine): number;
    join(line: LiftLine): boolean;
    leave(): void;
    spot(): { x: number; z: number; heading: number; ahead: number } | null;
    hurry: boolean;
    // has this chair (or bar) been given to people walking up to it?
    taken(line: LiftLine, mover: number): boolean;
}

interface NetSegment { ax: number; az: number; bx: number; bz: number }

const VISIBLE_DISTANCE = 1000;      // chairs/cabins further away than this are not drawn
const STRUCTURES_WITHIN = 5000;     // pylons and stations further away than this neither
const RIDERS_DISTANCE = 300;        // ...and the people riding them (each is detailed)
const CELL = 400;                   // towers and stations are grouped in squares this big

// The chairs hang on the outside of the rope (local -x is the outside:
// the up rope is on the right of the way up, as the ride camera expects)
const OUTSIDE = -1;
const CHAIR_CENTRE = OUTSIDE * 0.35;
const SEAT_TOP = -HANGER_LENGTH + 0.045;
// where your feet go on a chair (in the chair's space)
const RIDER_POSITION = new pc.Vec3(CHAIR_CENTRE + 0.275, SEAT_TOP + 0.09 - 0.614, 0.2);
// ...in a gondola cabin (it hangs to the outside of the rope too)
const CABIN_CENTRE = OUTSIDE * 1.2;
const CABIN_FLOOR = -3.25;
const GONDOLA_RIDER = new pc.Vec3(CABIN_CENTRE + 0.4, CABIN_FLOOR, -0.62);
// ...and in a cable car cabin (hanging right under its track ropes)
const TRAM_FLOOR = -6.3;
const TRAM_RIDER = new pc.Vec3(0.6, TRAM_FLOOR, -2.03);

// Colours
const STEEL: RGB = [150, 155, 158];
const DARK: RGB = [46, 49, 54];
const CONCRETE: RGB = [168, 166, 160];
const YELLOW: RGB = [226, 176, 36];
const RED: RGB = [176, 34, 28];
const SEAT: RGB = [40, 46, 58];
const WOOD: RGB = [120, 82, 54];
const GLASS: RGB = [54, 72, 92];
const ROOF: RGB = [70, 72, 76];
const ROOF_SNOW: RGB = [236, 240, 246];         // snow lying on the roofs

// Fade for skipping a ride
const FADE_OUT = 0.6, BLACK = 0.5, FADE_IN = 0.8;

type Kind = 'chair' | 'tbar' | 'platter' | 'gondola' | 'tram';

// What differs between the kinds of lift
interface Spec {
    typeName: string;
    gauge: number;              // metres between the up and down rope
    loadAt: number;             // where you get on (metres from the bottom wheel)
    unload: number;             // where you get off (metres before the top wheel)
    stationHeight: number;      // rope above the station floor
    towerHeight: number;        // usual tower height (raised where needed)
    maxHeight: number;          // tallest tower allowed
    clearance: number;          // rope at least this high over the snow
    maxSpan: number;            // longer gaps between map towers get an extra tower
    minSpan: number;            // gaps shorter than this get taller towers instead
    room: number;               // an added tower stays this far from the others
    towerRadius: number;
    speed: number;              // metres per second
    seated: boolean;            // ride sitting (chair, cabin) or standing on skis (drag lift)
    enclosed: boolean;          // a station building you walk into (gondola, cable car)
    stationLength: number;      // the rope is level this far into the line (where you get on)
}

const SPECS: Record<Kind, Spec> = {
    chair: {
        typeName: 'CHAIRLIFT', gauge: CHAIR_GAUGE, loadAt: CHAIR_LOAD_AT, unload: CHAIR_UNLOAD,
        stationHeight: STATION_ROPE_HEIGHT, towerHeight: CHAIR_TOWER_HEIGHT, maxHeight: MAX_TOWER_HEIGHT,
        clearance: CHAIR_CLEARANCE, maxSpan: MAX_CHAIR_SPAN, minSpan: 90, room: 12, towerRadius: 0.38,
        speed: CHAIR_SPEED, seated: true, enclosed: false, stationLength: STATION_LENGTH
    },
    tbar: {
        typeName: 'T-BAR', gauge: TBAR_GAUGE, loadAt: TBAR_LOAD_AT, unload: TBAR_UNLOAD,
        stationHeight: TBAR_STATION_HEIGHT, towerHeight: TBAR_TOWER_HEIGHT, maxHeight: 12,
        clearance: TBAR_CLEARANCE, maxSpan: MAX_TBAR_SPAN, minSpan: 35, room: 8, towerRadius: 0.17,
        speed: TBAR_SPEED, seated: false, enclosed: false, stationLength: STATION_LENGTH
    },
    platter: {
        typeName: 'PLATTER LIFT', gauge: TBAR_GAUGE, loadAt: TBAR_LOAD_AT, unload: TBAR_UNLOAD,
        stationHeight: TBAR_STATION_HEIGHT, towerHeight: TBAR_TOWER_HEIGHT, maxHeight: 12,
        clearance: TBAR_CLEARANCE, maxSpan: MAX_TBAR_SPAN, minSpan: 35, room: 8, towerRadius: 0.17,
        speed: TBAR_SPEED, seated: false, enclosed: false, stationLength: STATION_LENGTH
    },
    // a loop of small cabins (8 seats), like a chairlift with walls
    gondola: {
        typeName: 'GONDOLA', gauge: 5.6, loadAt: 7, unload: 4,
        stationHeight: GONDOLA_ROPE_HEIGHT, towerHeight: 16, maxHeight: 50,
        clearance: 10, maxSpan: 420, minSpan: 140, room: 20, towerRadius: 0.55,
        speed: 6, seated: true, enclosed: true, stationLength: 12
    },
    // a cable car: two big cabins shuttling up and down, passing in the middle
    tram: {
        typeName: 'CABLE CAR', gauge: 8, loadAt: TRAM_STOP, unload: TRAM_STOP,
        stationHeight: TRAM_ROPE_HEIGHT, towerHeight: 40, maxHeight: 130,
        clearance: 28, maxSpan: 4000, minSpan: 700, room: 120, towerRadius: 1.5,
        speed: TRAM_SPEED, seated: true, enclosed: true, stationLength: TRAM_STOP + 4
    }
};

interface Support { a: number; y: number; tower: boolean }

interface RopePoint { x: number; y: number; z: number; heading: number }

export class LiftLine {
    readonly name: string;
    readonly kind: Kind;
    readonly bx: number; readonly bz: number;
    readonly dirX: number; readonly dirZ: number;
    readonly rightX: number; readonly rightZ: number;
    readonly length: number;
    readonly heading: number;
    readonly gauge: number;
    supports: Support[] = [];
    readonly loop: number;
    readonly speed: number;
    readonly spacing: number;
    readonly count: number;
    readonly seats: number;
    readonly bubble: boolean;           // chairs with a plastic weather cover
    readonly loadAt: number;
    readonly spec: Spec;
    travel = Math.random() * 1000;  // how far the rope has moved (metres)

    // drawing the chairs/bars
    matrices!: Float32Array;
    buffer!: pc.VertexBuffer;
    movers!: pc.Entity;
    cabins: pc.Entity[] = [];       // a cable car's two cabins
    // the people riding (chairs and gondolas): a few loads (one person,
    // half full, full), each drawn many times like the chairs
    riders: { matrices: Float32Array; buffer: pc.VertexBuffer; instance: pc.MeshInstance; shown: number }[] = [];
    // where people sit on a chair (or in a cabin), and who sits where in
    // each of those loads (their outfits: resortSkiers.ts)
    seatList: Seat[] = [];
    loadPeople: { seat: number; outfit: number }[][] = [];
    // which load each chair carries, decided once each time it comes
    // round (`rounds`: the round it was decided for)
    readonly loads: Int8Array;
    readonly rounds: Int32Array;
    // people get on here one by one, where you can see it (liftQueues.ts)
    held = false;
    // the bars someone is being pulled up by, drawn there instead
    readonly towing = new Set<number>();
    // the middle of the line (to know when it is near the camera)
    readonly midX: number; readonly midZ: number;
    // a gondola's or cable car's doors: bottom and top (liftStations.ts)
    doors: [StationDoor, StationDoor] | null = null;

    // `pulls`: how far its bottom and top wheels stand up (down) the line
    // from where the map has them, next to another lift's station;
    // `asides`: ...and to its right
    constructor(lift: Lift, kind: Kind, ground: ResortGround, { pulls, asides }: Moves = { pulls: [0, 0], asides: [0, 0] }) {
        this.kind = kind;
        let points = lift.points;
        let towers = lift.towers;
        // the data should go bottom to top; make sure
        const [ax, az] = points[0], [ex, ez] = points[points.length - 1];
        if (ground.surfaceHeight(ax, az) > ground.surfaceHeight(ex, ez)) {
            points = [...points].reverse();
            towers = [...towers].reverse();
        }
        let [bx, bz] = points[0], [tx, tz] = points[points.length - 1];
        const mapped = Math.hypot(tx - bx, tz - bz), ux = (tx - bx) / mapped, uz = (tz - bz) / mapped;
        bx += ux * pulls[0] - uz * asides[0]; bz += uz * pulls[0] + ux * asides[0];
        tx -= ux * pulls[1] + uz * asides[1]; tz -= uz * pulls[1] - ux * asides[1];
        this.bx = bx; this.bz = bz;
        this.length = Math.hypot(tx - bx, tz - bz);
        this.dirX = (tx - bx) / this.length;
        this.dirZ = (tz - bz) / this.length;
        // right-hand side when going up
        this.rightX = -this.dirZ;
        this.rightZ = this.dirX;
        this.heading = Math.atan2(this.dirX, this.dirZ) * 180 / Math.PI;
        this.midX = (bx + tx) / 2;
        this.midZ = (bz + tz) / 2;

        const spec = SPECS[kind];
        this.spec = spec;
        this.name = lift.name ? `${lift.name.toUpperCase()} ${spec.typeName}` : spec.typeName;
        this.gauge = spec.gauge;
        this.loadAt = spec.loadAt;
        this.seats = kind === 'chair' || kind === 'gondola' ? (lift.occupancy >= 2 ? Math.min(8, lift.occupancy) : 4) : 1;
        // (as mapped; where the map doesn't say, the big modern chairs have them)
        this.bubble = kind === 'chair' && (lift.bubble ?? this.seats >= 6);
        this.speed = spec.speed;
        this.spacing = kind === 'chair' ? Math.max(14, this.seats * 7) : kind === 'gondola' ? GONDOLA_SPACING : TBAR_SPACING;
        this.loop = 2 * this.length + Math.PI * this.gauge;
        this.count = kind === 'tram' ? 2 : Math.max(1, Math.floor(this.loop / this.spacing));
        this.loads = new Int8Array(this.count);
        this.rounds = new Int32Array(this.count).fill(-1);

        // The towers on the map, measured along the line
        const towerAt: number[] = [];
        points.forEach(([x, z], i) => {
            if (!towers[i]) return;
            const a = (x - bx) * this.dirX + (z - bz) * this.dirZ;
            if (a > spec.stationLength + 6 && a < this.length - spec.stationLength - 6) towerAt.push(a);
        });
        this.planSupports(ground, towerAt);
    }

    // The highest snow under either rope at distance `a` up the line
    groundAt(ground: ResortGround, a: number): number {
        const half = this.gauge / 2;
        const x = this.bx + this.dirX * a, z = this.bz + this.dirZ * a;
        return Math.max(
            ground.surfaceHeight(x, z),
            ground.surfaceHeight(x + this.rightX * half, z + this.rightZ * half),
            ground.surfaceHeight(x - this.rightX * half, z - this.rightZ * half)
        );
    }

    private planSupports(ground: ResortGround, towerAt: number[]) {
        const L = this.length;
        const { stationHeight, towerHeight, clearance, maxSpan, minSpan, maxHeight, room } = this.spec;
        const stationLength = this.spec.stationLength;

        // Stations: the rope is level from the wheel to the station's end
        const bottomY = this.groundAt(ground, this.loadAt) + stationHeight;
        const topY = this.groundAt(ground, L - this.loadAt) + stationHeight;
        const list: Support[] = [
            { a: 0, y: bottomY, tower: false },
            { a: stationLength, y: Math.max(bottomY, this.groundAt(ground, stationLength) + stationHeight), tower: false }
        ];
        // towers, with extra ones where the map has long gaps
        const stops = [stationLength, ...towerAt.sort((p, q) => p - q), L - stationLength];
        for (let i = 1; i < stops.length; i++) {
            const from = stops[i - 1], to = stops[i];
            const extra = Math.ceil((to - from) / maxSpan) - 1;
            for (let k = 1; k <= extra; k++) {
                const a = from + (to - from) * k / (extra + 1);
                list.push({ a, y: this.groundAt(ground, a) + towerHeight, tower: true });
            }
            if (i < stops.length - 1) list.push({ a: to, y: this.groundAt(ground, to) + towerHeight, tower: true });
        }
        list.push({ a: L - stationLength, y: Math.max(topY, this.groundAt(ground, L - stationLength) + stationHeight), tower: false });
        list.push({ a: L, y: topY, tower: false });
        list.sort((p, q) => p.a - q.a);
        this.supports = list;

        // Make sure the rope clears the snow everywhere. Where it doesn't,
        // a long gap gets an extra tower at its worst point; a short gap
        // gets taller towers. (T-bars stay low: the bar has to reach you.)
        for (let round = 0; round < 60; round++) {
            let changed = false;
            for (let i = 1; i < list.length && !changed; i++) {
                const s0 = list[i - 1], s1 = list[i];
                let worst = 0, worstAt = 0;
                for (let a = s0.a + 3; a < s1.a - 1; a += 4) {
                    // (near a station the rope comes down to the station's height)
                    const fromEnd = Math.min(a, L - a) - stationLength;
                    const need = Math.min(clearance, stationHeight + Math.max(0, fromEnd) * 0.08);
                    const short = need - (this.ropeY(a) - this.groundAt(ground, a));
                    if (short > worst) { worst = short; worstAt = a; }
                }
                if (worst <= 0.05) continue;
                // (a new tower may go close to a station: real lifts often have one
                // just outside, where the ground rises)
                const longSpan = s1.a - s0.a > minSpan || !s0.tower || !s1.tower;
                if (longSpan && worstAt - s0.a > room && s1.a - worstAt > room) {
                    list.splice(i, 0, { a: worstAt, y: this.groundAt(ground, worstAt) + towerHeight, tower: true });
                    changed = true;
                } else {
                    for (const t of [s0, s1]) {
                        const height = t.y - this.groundAt(ground, t.a);
                        if (t.tower && height < maxHeight) {
                            t.y += Math.min(worst + 0.3, maxHeight - height);
                            changed = true;
                        }
                    }
                }
            }
            if (!changed) break;
        }
    }

    // Height of the rope at distance `a` up the line (sagging between supports)
    ropeY(a: number): number {
        const s = this.supports;
        if (a <= s[0].a) return s[0].y;
        for (let i = 1; i < s.length; i++) {
            if (a <= s[i].a) {
                const span = s[i].a - s[i - 1].a;
                const t = (a - s[i - 1].a) / (span || 1);
                const sag = span > 20 ? span * SAG * 4 * t * (1 - t) : 0;
                return s[i - 1].y + (s[i].y - s[i - 1].y) * t - sag;
            }
        }
        return s[s.length - 1].y;
    }

    // ---------- CABLE CAR TIMING ----------
    // `travel` is a clock (seconds). Cabin 0 waits at the bottom, rides
    // up, waits at the top, rides down; cabin 1 always does the opposite.

    get tramTrip(): number { return (this.length - 2 * TRAM_STOP) / TRAM_SPEED; }
    get tramPeriod(): number { return 2 * (TRAM_DWELL + this.tramTrip); }

    // where along the line a cabin is at time t
    tramAt(cabin: number, t: number): number {
        const T = this.tramTrip, P = this.tramPeriod;
        const low = TRAM_STOP, high = this.length - TRAM_STOP;
        let u = ((t % P) + P) % P;
        let a: number;
        // (cosine easing: speeds up gently, slows down into the station)
        if (u < TRAM_DWELL) a = low;
        else if ((u -= TRAM_DWELL) < T) a = low + (high - low) * (0.5 - 0.5 * Math.cos(Math.PI * u / T));
        else if ((u -= T) < TRAM_DWELL) a = high;
        else { u -= TRAM_DWELL; a = high - (high - low) * (0.5 - 0.5 * Math.cos(Math.PI * u / T)); }
        return cabin === 0 ? a : low + high - a;
    }

    // seconds from time t until a cabin next starts waiting at the bottom
    // (0 if it is waiting there now) or at the top
    tramUntil(cabin: number, t: number, top: boolean): number {
        const T = this.tramTrip, P = this.tramPeriod;
        // cabin 0 waits at the bottom from 0, at the top from DWELL + T
        let start = top ? TRAM_DWELL + T : 0;
        if (cabin === 1) start = (start + TRAM_DWELL + T) % P;
        const u = ((t % P) + P) % P;
        const since = ((u - start) % P + P) % P;
        return since < TRAM_DWELL ? 0 : P - since;
    }

    // A point of the rope loop, `s` metres round from the bottom wheel:
    // up the right side, round the top wheel, down the left side, round
    // the bottom wheel
    ropePoint(s: number, out: RopePoint): RopePoint {
        const L = this.length, half = this.gauge / 2, arc = Math.PI * half;
        s = ((s % this.loop) + this.loop) % this.loop;
        let a: number, side: number, da: number, dside: number;
        if (s < L) {
            a = s; side = half; da = 1; dside = 0;
        } else if (s < L + arc) {
            const angle = (s - L) / half;
            a = L + Math.sin(angle) * half; side = Math.cos(angle) * half;
            da = Math.cos(angle); dside = -Math.sin(angle);
        } else if (s < 2 * L + arc) {
            a = L - (s - L - arc); side = -half; da = -1; dside = 0;
        } else {
            const angle = (s - 2 * L - arc) / half;
            a = -Math.sin(angle) * half; side = -Math.cos(angle) * half;
            da = -Math.cos(angle); dside = Math.sin(angle);
        }
        out.x = this.bx + this.dirX * a + this.rightX * side;
        out.z = this.bz + this.dirZ * a + this.rightZ * side;
        out.y = this.ropeY(Math.max(0, Math.min(L, a)));
        const hx = this.dirX * da + this.rightX * dside, hz = this.dirZ * da + this.rightZ * dside;
        out.heading = Math.atan2(hx, hz) * 180 / Math.PI;
        return out;
    }

    // Where chair (or bar) number i is on the loop
    moverAt(i: number): number {
        return ((i * this.spacing + this.travel) % this.loop + this.loop) % this.loop;
    }

    // A world point `a` up the line and `side` metres to the right
    at(a: number, side: number): { x: number; z: number } {
        return {
            x: this.bx + this.dirX * a + this.rightX * side,
            z: this.bz + this.dirZ * a + this.rightZ * side
        };
    }
}

// ---------- BUILDING ----------

// Places what `build` adds at a point, turned to face along `heading`
function placed(b: MeshBuilder, x: number, y: number, z: number, heading: number, build: () => void) {
    b.transform = new pc.Mat4().setTRS(new pc.Vec3(x, y, z), new pc.Quat().setFromEulerAngles(0, heading, 0), pc.Vec3.ONE);
    build();
    b.transform = null;
}

function buildTower(b: MeshBuilder, line: LiftLine, support: Support, ground: ResortGround) {
    const half = line.gauge / 2;
    const { x, z } = line.at(support.a, 0);
    const foot = ground.surfaceHeight(x, z) - 0.6;
    const top = support.y;
    if (line.kind === 'tram') { buildLatticeTower(b, line, support, foot); return; }
    const chair = line.spec.seated;           // (chairlifts and gondolas: big towers)
    const radius = line.spec.towerRadius;
    // concrete foundation, tapered steel column, crossarm, rope wheels
    if (chair) b.addCylinder(x, foot - 0.4, z, 0.95, 1.1, 10, CONCRETE);
    b.addBeam([x, foot, z], [x, top - (chair ? 0.85 : 0.45), z], radius, STEEL, 10);
    const arm = top - (chair ? 0.7 : 0.38);
    const l = line.at(support.a, -half - (chair ? 0.6 : 0.3)), r = line.at(support.a, half + (chair ? 0.6 : 0.3));
    b.addBeam([l.x, arm, l.z], [r.x, arm, r.z], chair ? 0.2 : 0.09, STEEL, 8);
    for (const side of [-half, half]) {
        const p = line.at(support.a, side);
        placed(b, p.x, top - 0.18, p.z, line.heading, () => {
            const long = chair ? 2.6 : 1.1;
            b.addRoundedBox([0, 0, 0], [0.16, 0.24, long], 0.3, DARK);
            for (let k = 0; k < (chair ? 4 : 2); k++) {
                const along = -long / 2 + (k + 0.5) * long / (chair ? 4 : 2);
                b.addRoundedBox([0, 0.12, along], [0.2, 0.2, 0.2], 0.5, YELLOW);
            }
        });
        b.addBeam([p.x, arm, p.z], [p.x, top - 0.2, p.z], 0.06, STEEL, 6);
    }
    // (a little ladder up the column)
    if (chair) {
        const ladder = line.at(support.a, 0);
        const lx = ladder.x - line.dirX * (radius + 0.12), lz = ladder.z - line.dirZ * (radius + 0.12);
        b.addBeam([lx, foot + 1, lz], [lx, top - 1, lz], 0.025, DARK, 4);
    }
    addObstacle(x, z, radius + 0.15, 'A LIFT TOWER');
}

// A cable car's tower: a tall steel lattice, wide at the foot
function buildLatticeTower(b: MeshBuilder, line: LiftLine, support: Support, foot: number) {
    const half = line.gauge / 2;
    const top = support.y;
    const height = top - foot;
    const baseHalf = Math.max(3, height * 0.12), topHalf = 1.4;
    // the corners at a height (across, along)
    const corner = (h: number, sx: number, sz: number): Vec3Tuple => {
        const w = baseHalf + (topHalf - baseHalf) * (h / height);
        const p = line.at(support.a + sz * w, sx * w);
        return [p.x, foot + h, p.z];
    };
    const legs: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [sx, sz] of legs) b.addBeam(corner(0, sx, sz), corner(height - 2, sx, sz), 0.28, STEEL, 6);
    // cross braces every few metres
    const levels = Math.max(2, Math.round(height / 8));
    for (let k = 0; k <= levels; k++) {
        const h0 = (height - 2) * k / levels, h1 = (height - 2) * Math.min(levels, k + 1) / levels;
        for (let i = 0; i < 4; i++) {
            const [ax, az] = legs[i], [bx, bz] = legs[(i + 1) % 4];
            b.addBeam(corner(h0, ax, az), corner(h0, bx, bz), 0.1, STEEL, 4);
            if (k < levels) b.addBeam(corner(h0, ax, az), corner(h1, bx, bz), 0.07, STEEL, 4);
        }
    }
    // the head: a wide beam with saddles for the track ropes
    const l = line.at(support.a, -half - 2), r = line.at(support.a, half + 2);
    b.addBeam([l.x, top - 1.6, l.z], [r.x, top - 1.6, r.z], 0.6, STEEL, 8);
    for (const side of [-half, half]) {
        const p = line.at(support.a, side);
        placed(b, p.x, top - 0.6, p.z, line.heading, () => {
            b.addRoundedBox([0, 0, 0], [1.4, 0.9, 7], 0.2, DARK);
            b.addRoundedBox([0, 0.5, 0], [1.2, 0.2, 6.6], 0.3, YELLOW);
        });
    }
    for (const [sx, sz] of legs) {
        const p = corner(0, sx, sz);
        addObstacle(p[0], p[2], 0.6, 'A CABLE CAR TOWER');
    }
}

// A gondola or cable car station: a building you walk into, with the
// bullwheel inside and an opening where the rope goes out
function buildTerminal(b: MeshBuilder, line: LiftLine, top: boolean, ground: ResortGround) {
    const half = line.gauge / 2;
    const tram = line.kind === 'tram';
    const a = top ? line.length : 0;
    const inward = top ? -1 : 1;
    const ropeY = line.ropeY(a);
    const floorY = ropeY - line.spec.stationHeight;
    const width = line.gauge + (tram ? 11 : 7);
    const { back, front } = stationSize(line);          // behind the wheel, and towards the other station
    const door = line.doors![top ? 1 : 0];
    const doorAt = (door.along - a) * inward;           // (from the wheel, like `along` below)
    const { side: doorSide, entry } = door;
    const length = back + front;
    const roofY = ropeY + (tram ? 5 : 3);
    const height = roofY - floorY;
    const mid = line.at(a + inward * (front - back) / 2, 0);
    const box = (along: number, side: number, y: number, size: Vec3Tuple, color: RGB) => {
        const p = line.at(a + inward * along, side);
        placed(b, p.x, y, p.z, line.heading, () => b.addRoundedBox([0, 0, 0], size, 0.04, color));
    };

    // floor slab on a concrete plinth (down into the slope)
    const lowest = Math.min(
        ground.surfaceHeight(line.at(a - inward * back, -width / 2).x, line.at(a - inward * back, -width / 2).z),
        ground.surfaceHeight(line.at(a + inward * front, width / 2).x, line.at(a + inward * front, width / 2).z),
        floorY) - 1;
    if (!door.below) {
        placed(b, mid.x, (floorY + lowest) / 2, mid.z, line.heading, () =>
            b.addRoundedBox([0, 0, 0], [width, floorY - lowest, length], 0.02, CONCRETE));
    } else {
        // the way in is through the plinth: a lobby in it, the stairs
        // round the corner behind the wall
        const base = Math.min(lowest, entry - 1), deep = 2.2, from = doorAt - 4.8, to = doorAt + DOOR_HALF, ceiling = entry + DOOR_HEIGHT;
        const block = (a0: number, a1: number, s0: number, s1: number, y0: number, y1: number, color = CONCRETE) =>
            box((a0 + a1) / 2, doorSide * (s0 + s1) / 2, (y0 + y1) / 2, [Math.abs(s1 - s0), y1 - y0, a1 - a0], color);
        const w = width / 2, inner = w - deep;
        block(-back, front, -w, inner, base, floorY);
        block(-back, from, inner, w, base, floorY);
        block(to, front, inner, w, base, floorY);
        block(from, to, inner, w, base, entry);
        block(from, to, inner, w, ceiling, floorY);
        block(from, doorAt - DOOR_HALF, w - 0.35, w, entry, ceiling);
        // (a light over the lobby)
        block(doorAt - 0.8, doorAt + 0.8, w - 1.3, w - 1.1, ceiling - 0.06, ceiling, [255, 244, 214]);
    }
    // the bullwheel
    const centre = line.at(a, 0);
    b.addCylinder(centre.x, ropeY - 0.2, centre.z, half + 0.15, 0.4, 32, DARK);
    b.addCylinder(centre.x, ropeY - 0.25, centre.z, half - 0.3, 0.5, 32, STEEL);
    b.addBeam([centre.x, floorY, centre.z], [centre.x, ropeY - 0.25, centre.z], 0.5, STEEL, 10);
    // walls: concrete below, a band of windows, wood above; open at the front
    // (one of the side walls has a doorway in it: the way in at the
    // bottom, the way out at the top)
    const wall = (from: number, to: number, side: number) => {
        const middle = (from + to) / 2, long = to - from;
        box(middle, side * width / 2, floorY + 1.0, [0.35, 2.0, long], CONCRETE);
        box(middle, side * width / 2, floorY + 2.75, [0.3, 1.5, long], GLASS);
        box(middle, side * width / 2, (floorY + 3.5 + roofY) / 2, [0.35, roofY - floorY - 3.5, long], tram ? CONCRETE : WOOD);
    };
    wall(-back, front, -doorSide);
    if (door.below) wall(-back, front, doorSide);
    else {
        wall(-back, doorAt - DOOR_HALF, doorSide);
        wall(doorAt + DOOR_HALF, front, doorSide);
        const doorTop = entry + DOOR_HEIGHT;
        box(doorAt, doorSide * width / 2, (doorTop + roofY) / 2, [0.35, roofY - doorTop, DOOR_HALF * 2], tram ? CONCRETE : WOOD);
    }
    // (where the snow lies higher than the floor: the way in is at the
    // snow's height, onto a landing inside)
    if (entry > floorY + 0.03) {
        box(doorAt, doorSide * width / 2, (floorY + entry) / 2, [0.35, entry - floorY, DOOR_HALF * 2], CONCRETE);
        box(doorAt - 1.5, doorSide * (width / 2 - 0.75), (floorY + entry) / 2, [1.5, entry - floorY, 6.2], CONCRETE);
    }
    box(-back, 0, floorY + height / 2, [width, height, 0.35], tram ? CONCRETE : WOOD);
    // over the opening at the front, and the roof
    box(front, 0, (ropeY + 1.2 + roofY) / 2, [width, roofY - ropeY - 1.2, 0.35], tram ? CONCRETE : WOOD);
    placed(b, mid.x, roofY + 0.2, mid.z, line.heading, () => {
        b.addRoundedBox([0, 0, 0], [width + 1.2, 0.4, length + 1.2], 0.1, ROOF);
        // (snow on the flat roof, blown off the edges)
        b.addRoundedBox([0, 0.38, 0], [width + 0.4, 0.38, length + 0.4], 0.45, ROOF_SNOW);
    });
    // the doorway's dark steel frame, and the steps up to it
    for (const end of [-1, 1]) box(doorAt + end * DOOR_HALF, doorSide * (width / 2 + 0.05), entry + DOOR_HEIGHT / 2, [0.45, DOOR_HEIGHT, 0.14], DARK);
    if (door.steps > 0) buildSteps(b, line, door, ground);
    // the walls block skiers (in a line of circles), except in the doorway
    for (let along = -back; along <= front; along += 1.5) {
        for (const side of [-1, 1]) {
            if (side === doorSide && Math.abs(along - doorAt) < DOOR_HALF + 0.7) continue;
            const p = line.at(a + inward * along, side * width / 2);
            addObstacle(p.x, p.z, 0.8, 'THE LIFT STATION');
        }
    }
    for (let side = -width / 2; side <= width / 2; side += 1.5) {
        const p = line.at(a - inward * back, side);
        addObstacle(p.x, p.z, 0.8, 'THE LIFT STATION');
    }
}

// How far a gondola or cable car station reaches behind its wheel, in
// front of it, and how wide it is
function stationSize(line: LiftLine): { back: number; front: number; width: number } {
    const tram = line.kind === 'tram';
    return { back: tram ? 9 : 6, front: line.loadAt + (tram ? 9 : 7), width: line.gauge + (tram ? 11 : 7) };
}

// Concrete steps from the snow up to a station's door, a handrail each side
const STEP_RISE = 0.17;
function buildSteps(b: MeshBuilder, line: LiftLine, door: StationDoor, ground: ResortGround) {
    const drop = door.entry - door.snow, count = Math.max(1, Math.round(drop / STEP_RISE)), deep = door.steps / count;
    const point = (along: number, out: number) => line.at(door.along + along, door.side * (door.wall + out));
    for (let i = 0; i < count; i++) {
        const top = door.entry - drop * i / count, out = (i + 0.5) * deep, p = point(0, out);
        const low = Math.min(...[-1.7, 0, 1.7].map(k => { const q = point(k, out); return ground.surfaceHeight(q.x, q.z); }), top) - 0.6;
        placed(b, p.x, (top + low) / 2, p.z, line.heading, () => b.addRoundedBox([0, 0, 0], [deep + 0.02, top - low, 3.3], 0.01, CONCRETE));
    }
    for (const end of [-1.6, 1.6]) {
        const rail = (out: number, up: number): Vec3Tuple => { const p = point(end, out); return [p.x, door.entry - drop * out / door.steps + up, p.z]; };
        const posts = Math.max(1, Math.round(door.steps / 1.6));
        for (let i = 0; i <= posts; i++) {
            const out = 0.3 + (door.steps - 0.4) * i / posts;
            b.addBeam(rail(out, -0.1), rail(out, 0.95), 0.025, STEEL, 6);
            const p = point(end + Math.sign(end) * 0.15, out);
            addObstacle(p.x, p.z, 0.3, 'THE LIFT STATION');
        }
        for (const up of [0.5, 0.95]) b.addBeam(rail(0.3, up), rail(door.steps - 0.1, up), 0.03, STEEL, 6);
    }
}

// Where a chairlift's skiers come in at the bottom (the carpet, the
// gates and the net funnel, on the up-rope side)
function inLoadingArea(line: LiftLine, x: number, z: number): boolean {
    if (line.kind !== 'chair') return false;
    const dx = x - line.bx, dz = z - line.bz;
    const along = dx * line.dirX + dz * line.dirZ;
    const out = dx * line.rightX + dz * line.rightZ;
    return along > -1 && along < STATION_LENGTH + 3 && out > line.gauge / 2 - 1.5 && out < 28;
}

// Set while the lifts are built: false where a station part would stand
// in another lift's way in (two lifts sharing one station)
let stationIsClear: (x: number, z: number, own: LiftLine) => boolean = () => true;

// A station at one end of the line (a = 0 bottom, a = length top)
function buildStation(b: MeshBuilder, line: LiftLine, top: boolean, ground: ResortGround) {
    if (line.spec.enclosed) { buildTerminal(b, line, top, ground); return; }
    const half = line.gauge / 2;
    const a = top ? line.length : 0;
    const inward = top ? -1 : 1;              // towards the other station
    const y = line.ropeY(a);
    const centre = line.at(a, 0);
    const groundY = ground.surfaceHeight(centre.x, centre.z);
    const chair = line.kind === 'chair';

    // the bullwheel and the column it turns on
    b.addCylinder(centre.x, y - 0.16, centre.z, half + 0.12, 0.32, 32, DARK);
    b.addCylinder(centre.x, y - 0.2, centre.z, half - 0.25, 0.4, 32, STEEL);
    b.addBeam([centre.x, groundY - 0.5, centre.z], [centre.x, y - 0.2, centre.z], chair ? 0.45 : 0.25, STEEL, 10);
    addObstacle(centre.x, centre.z, chair ? 0.7 : 0.4, 'THE LIFT STATION');

    if (chair) {
        // the machine housing over the wheel, and a roof over the loading area
        const housing = line.at(a + inward * -0.5, 0);
        placed(b, housing.x, y + 1.25, housing.z, line.heading, () => {
            b.addRoundedBox([0, 0, 0], [line.gauge + 1.8, 1.4, 6.5], 0.25, RED);
            b.addRoundedBox([0, 0.8, 0], [line.gauge + 2.0, 0.25, 6.8], 0.3, ROOF);
            b.addRoundedBox([0, 0.98, 0], [line.gauge + 1.5, 0.2, 6.3], 0.45, ROOF_SNOW);
        });
        const roofMiddle = line.at(a + inward * (STATION_LENGTH / 2 + 0.25), 0);
        const roofY = y + 2.7;
        placed(b, roofMiddle.x, roofY, roofMiddle.z, line.heading, () => {
            b.addRoundedBox([0, 0, 0], [line.gauge + 3.4, 0.35, STATION_LENGTH + 3], 0.2, ROOF);
            b.addRoundedBox([0, 0.28, 0], [line.gauge + 2.8, 0.25, STATION_LENGTH + 2.4], 0.45, ROOF_SNOW);
        });
        // its columns, outside both ropes
        for (const side of [-1, 1]) {
            for (const along of [-1, STATION_LENGTH + 1.5]) {   // (clear of the gates and the carpet)
                const p = line.at(a + inward * along, side * (half + 1.6));
                if (!stationIsClear(p.x, p.z, line)) continue;
                const g = ground.surfaceHeight(p.x, p.z);
                b.addBeam([p.x, g - 0.5, p.z], [p.x, roofY, p.z], 0.12, STEEL, 6);
                addObstacle(p.x, p.z, 0.25, 'THE LIFT STATION');
            }
        }
    } else {
        // a small cover over the T-bar wheel
        const housing = line.at(a, 0);
        placed(b, housing.x, y + 0.75, housing.z, line.heading, () => {
            b.addRoundedBox([0, 0, 0], [line.gauge + 1, 0.9, 3], 0.25, YELLOW);
        });
    }

    // the lift operator's hut, behind the wheel on the outside
    // (a drag lift's is on the other side: its entrance corridor is on this one)
    const hut = line.at(a - inward * 5, (line.kind === 'chair' ? 1 : -1) * (half + 2.5));
    if (!stationIsClear(hut.x, hut.z, line)) return;
    const hutY = ground.surfaceHeight(hut.x, hut.z);
    placed(b, hut.x, hutY, hut.z, line.heading, () => {
        b.addRoundedBox([0, 0.9, 0], [2.6, 2.4, 2.6], 0.05, WOOD);
        b.addRoundedBox([0, 1.5, 0], [2.65, 0.9, 2.2], 0.05, GLASS);
        b.addRoundedBox([0, 2.35, 0], [3.2, 0.25, 3.2], 0.1, ROOF);
        b.addRoundedBox([0, 2.52, 0], [2.8, 0.2, 2.8], 0.45, ROOF_SNOW);
    });
    addObstacle(hut.x, hut.z, 1.6, 'THE LIFT HUT');
}

// A chair, hanging from its grip (at 0,0,0), facing +z. Like a modern
// detachable chair: a grip housing on the rope, one hanger tube curving
// down behind the backs, padded seats and backs for each person, a
// coloured moulded shell behind them, armrests and a footrest bar.
// `bubbleRim`: also draws an open bubble's frame (the see-through shell
// itself goes in a mesh of its own).
function buildChair(b: MeshBuilder, seats: number, withBar = true, bubbleRim = false) {
    const cx = CHAIR_CENTRE;
    const width = seats * 0.5 + 0.2;
    const half = width / 2;
    // the grip: a housing on the rope with its rollers, and the hanger
    b.addRoundedBox([0, 0.1, 0], [0.24, 0.3, 0.86], 0.45, DARK);
    b.addRoundedBox([0, 0.27, 0], [0.2, 0.06, 0.7], 0.5, STEEL);
    for (const z of [-0.3, 0.3]) b.addEllipsoid([-0.13, 0.02, z], [0.03, 0.07, 0.07], { sides: 10, stacks: 5, color: DARK });
    b.addTube([[0, -0.02, 0], [cx * 0.45, -0.12, 0], [cx * 0.85, -0.38, 0], [cx, -0.75, -0.04],
        [cx, -1.25, -0.2], [cx, -1.62, -0.52], [cx, -1.95, -0.6], [cx, -2.3, -0.55]], 0.055, 10, STEEL);
    // the frame: a beam behind the backs and one under the seats, with
    // the side frames curving round into the armrests
    b.addBeam([cx - half, -1.78, -0.52], [cx + half, -1.78, -0.52], 0.04, STEEL, 8);
    b.addBeam([cx - half, -2.47, -0.12], [cx + half, -2.47, -0.12], 0.05, DARK, 8);
    for (const end of [-1, 1]) {
        const x = cx + end * half;
        b.addTube([[x, -1.78, -0.52], [x, -2.2, -0.47], [x, -2.47, -0.36], [x, -2.47, 0.22], [x, -2.38, 0.3]], 0.032, 8, STEEL);
        // armrest with a padded top
        b.addTube([[x, -2.47, 0.12], [x, -2.15, 0.1], [x, -2.1, -0.05], [x, -2.12, -0.4]], 0.026, 6, STEEL);
        b.addRoundedBox([x, -2.09, -0.12], [0.07, 0.05, 0.36], 0.5, SEAT);
        // the hub the bubble turns on
        b.addEllipsoid([x + end * 0.04, BUBBLE_PIVOT_Y, BUBBLE_PIVOT_Z], [0.04, 0.09, 0.09], { sides: 10, stacks: 6, color: DARK });
    }
    // a seat and a back cushion for each person
    for (let i = 0; i < seats; i++) {
        const x = cx - half + 0.1 + 0.25 + i * 0.5;
        b.addRoundedBox([x, -2.4, -0.02], [0.46, 0.1, 0.54], 0.55, SEAT);              // seat (a little higher at the front)
        b.addRoundedBox([x, -2.36, 0.2], [0.44, 0.05, 0.1], 0.7, SEAT);
        b.transform = new pc.Mat4().setTRS(new pc.Vec3(x, -2.06, -0.4), new pc.Quat().setFromEulerAngles(-12, 0, 0), pc.Vec3.ONE);
        b.addRoundedBox([0, 0, 0], [0.44, 0.58, 0.08], 0.55, SEAT);                      // back
        b.addRoundedBox([0, -0.18, 0.04], [0.4, 0.14, 0.05], 0.7, SEAT);               // (lumbar roll)
        b.transform = null;
    }
    // the moulded shell behind the backs, in the lift's colour
    b.transform = new pc.Mat4().setTRS(new pc.Vec3(cx, -2.08, -0.47), new pc.Quat().setFromEulerAngles(-12, 0, 0), pc.Vec3.ONE);
    b.addRoundedBox([0, 0, 0], [width - 0.02, 0.7, 0.05], 0.6, RED);
    b.transform = null;
    b.addRoundedBox([cx, -2.5, -0.05], [width - 0.04, 0.05, 0.6], 0.5, RED);          // under the seats
    if (withBar) {
        // the safety bar, swung up (an empty chair)
        b.transform = swung(BAR_HINGE_Y, BAR_HINGE_Z, BAR_UP);
        buildChairBar(b, seats);
        b.transform = null;
    }
    if (bubbleRim) {
        b.transform = swung(BUBBLE_PIVOT_Y, BUBBLE_PIVOT_Z, BUBBLE_OPEN);
        buildBubbleRim(b, seats);
        b.transform = null;
    }
}

// ---------- THE SAFETY BAR AND THE BUBBLE ----------
// Both turn on hinges across the chair (in the chair's space, at x = the
// chair's centre). The bar is built lowered over the laps, the bubble
// closed; turning them by BAR_UP / BUBBLE_OPEN degrees lifts them.
const BAR_HINGE_Y = -1.75, BAR_HINGE_Z = -0.42;      // top of the backrest
const BAR_UP = -60;
// the bubble is part of a cylinder round the riders' heads: opening it
// slides it up and over to the back, like a helmet's visor
const BUBBLE_PIVOT_Y = -2.0, BUBBLE_PIVOT_Z = -0.3, BUBBLE_RADIUS = 0.88;
const BUBBLE_OPEN = -112;

// A transform: turned `degrees` round a hinge across the chair
function swung(y: number, z: number, degrees: number): pc.Mat4 {
    return new pc.Mat4().setTRS(new pc.Vec3(CHAIR_CENTRE, y, z), new pc.Quat().setFromEulerAngles(degrees, 0, 0), pc.Vec3.ONE);
}

// The bar, lowered, with the hinge at (0, 0, 0): an arm down each side,
// the padded bar across the laps, and a footrest for every two people
function buildChairBar(b: MeshBuilder, seats: number) {
    const half = (seats * 0.5 + 0.2) / 2 + 0.04;
    for (const end of [-1, 1]) {
        b.addTube([[end * half, 0, 0], [end * half, -0.04, 0.25], [end * half, -0.14, 0.52], [end * half, -0.25, 0.72]], 0.03, 8, STEEL);
        b.addEllipsoid([end * half, 0, 0], [0.05, 0.06, 0.06], { sides: 10, stacks: 5, color: DARK });
    }
    b.addBeam([-half, -0.25, 0.74], [half, -0.25, 0.74], 0.032, STEEL, 8);
    b.addBeam([-half + 0.15, -0.25, 0.74], [half - 0.15, -0.25, 0.74], 0.042, DARK, 8);     // padding
    const pairs = Math.max(1, Math.round(seats / 2));
    for (let i = 0; i < pairs; i++) {
        const x = -half + 0.04 + (2 * half - 0.08) * (i + 0.5) / pairs;
        // two rods down to a footrest plate under the skis
        for (const side of [-0.18, 0.18]) b.addTube([[x + side, -0.25, 0.74], [x + side, -0.75, 0.76], [x + side, -1.16, 0.72]], 0.02, 6, STEEL);
        b.addRoundedBox([x, -1.2, 0.68], [0.62, 0.04, 0.2], 0.4, DARK);
    }
}

// The bubble, closed, with its pivot at (0, 0, 0): a smoked plastic
// hood from behind the heads, over the top and down in front. Flat
// across the middle, its ends curve round (like the end of an egg).
const BUBBLE_FROM = -25 * Math.PI / 180, BUBBLE_TO = 118 * Math.PI / 180;
function bubbleShape(seats: number) {
    const half = (seats * 0.5 + 0.2) / 2 + 0.24;
    return (t: number, angle: number): Vec3Tuple => {
        // t: -1 .. 1 across; the radius shrinks round the ends
        const round = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t), 6)), 1 / 6);
        const r = BUBBLE_RADIUS * Math.max(0.06, round);
        // (and it bulges a little lower at the front, as real hoods do)
        const front = Math.max(0, Math.sin(angle)) * 0.05;
        return [t * half, Math.cos(angle) * r, Math.sin(angle) * (r + front)];
    };
}
function buildChairBubble(b: MeshBuilder, seats: number) {
    const shape = bubbleShape(seats);
    const across = 28, steps = 20;
    b.addSurface(steps, across, (row, column) =>
        shape(-1 + 2 * column / across, BUBBLE_FROM + (BUBBLE_TO - BUBBLE_FROM) * row / steps));
}
// Its frame: dark edges round the hood (turns with it)
function buildBubbleRim(b: MeshBuilder, seats: number) {
    const shape = bubbleShape(seats);
    for (const angle of [BUBBLE_FROM, BUBBLE_TO]) {
        const edge: Vec3Tuple[] = [];
        for (let c = 0; c <= 28; c++) edge.push(shape(-1 + 2 * c / 28, angle));
        b.addTube(edge, 0.03, 6, DARK);
    }
    // a stiffening rib over the middle, and the arms to the hubs
    const rib: Vec3Tuple[] = [];
    for (let k = 0; k <= 12; k++) rib.push(shape(0, BUBBLE_FROM + (BUBBLE_TO - BUBBLE_FROM) * k / 12));
    b.addTube(rib, 0.018, 5, DARK);
    const half = (seats * 0.5 + 0.2) / 2 + 0.06;
    for (const end of [-1, 1]) {
        const tip = shape(end * 0.93, BUBBLE_FROM + (BUBBLE_TO - BUBBLE_FROM) * 0.45);
        b.addTube([[end * half, 0, 0], [tip[0] * 0.98, tip[1] * 0.9, tip[2] * 0.9]], 0.022, 6, DARK);
    }
}

// A gondola cabin for 8, hanging from its grip (at 0,0,0), facing +z.
// The windows go in `glass` (see-through), the rest in `frame`.
function buildGondolaCabin(frame: MeshBuilder, glass: MeshBuilder) {
    const cx = CABIN_CENTRE;
    frame.addRoundedBox([0, 0.06, 0], [0.18, 0.24, 0.6], 0.3, DARK);                 // grip
    frame.addTube([[0, 0, 0], [cx * 0.5, -0.25, 0], [cx, -0.55, 0], [cx, -1.05, 0]], 0.05, 8, STEEL);
    // (a real 8-seater: about 2.0 m wide, 2.3 m long, 2.1 m tall inside)
    frame.addRoundedBox([cx, -1.0, 0], [2.0, 0.2, 2.3], 0.5, RED);                  // roof
    frame.addRoundedBox([cx, -3.1, 0], [2.0, 0.5, 2.3], 0.3, RED);                  // lower body
    for (const x of [-0.98, 0.98]) for (const z of [-1.13, 1.13]) {
        frame.addBeam([cx + x, -1.1, z], [cx + x, -2.85, z], 0.035, DARK, 6);       // window pillars
    }
    frame.addRoundedBox([cx, -2.77, -0.78], [1.8, 0.09, 0.44], 0.3, SEAT);          // benches
    frame.addRoundedBox([cx, -2.77, 0.78], [1.8, 0.09, 0.44], 0.3, SEAT);
    frame.addRoundedBox([cx, -2.5, -1.08], [1.8, 0.5, 0.08], 0.3, SEAT);           // backrests
    frame.addRoundedBox([cx, -2.5, 1.08], [1.8, 0.5, 0.08], 0.3, SEAT);
    glass.addRoundedBox([cx, -1.97, 0], [1.94, 1.74, 2.24], 0.2, GLASS);
    // the ski rack on the outside of each end, with a few pairs of skis in it
    for (const end of [-1, 1]) {
        const z = end * 1.2;
        frame.addBeam([cx - 0.8, -2.95, z + end * 0.08], [cx + 0.8, -2.95, z + end * 0.08], 0.025, STEEL, 6);
        frame.addBeam([cx - 0.8, -1.75, z + end * 0.08], [cx + 0.8, -1.75, z + end * 0.08], 0.025, STEEL, 6);
        for (let i = 0; i < 4; i++) {
            const x = cx - 0.6 + i * 0.4;
            const color: RGB = ([[210, 40, 40], [30, 30, 34], [230, 200, 40], [40, 110, 200]] as RGB[])[(i + (end > 0 ? 1 : 0)) % 4];
            for (const side of [-0.04, 0.04]) {
                frame.addRoundedBox([x + side, -2.25, z + end * 0.13], [0.07, 1.6, 0.02], 0.3, color);
            }
        }
    }
}

// A cable car cabin for ~100 people, hanging from its carriage, facing +z
function buildTramCabin(frame: MeshBuilder, glass: MeshBuilder) {
    frame.addRoundedBox([0, 0.1, 0], [0.9, 0.6, 3.6], 0.3, DARK);                   // carriage on the ropes
    frame.addBeam([0, -0.1, -1.2], [0, -3.25, -0.8], 0.09, STEEL, 8);               // hanger
    frame.addBeam([0, -0.1, 1.2], [0, -3.25, 0.8], 0.09, STEEL, 8);
    frame.addRoundedBox([0, -3.35, 0], [3.0, 0.32, 5.2], 0.3, RED);                 // roof
    frame.addRoundedBox([0, -5.95, 0], [3.0, 0.7, 5.2], 0.2, RED);                  // lower body
    for (const x of [-1.45, 1.45]) for (const z of [-2.55, 0, 2.55]) {
        frame.addBeam([x, -3.5, z], [x, -5.6, z], 0.05, DARK, 6);
    }
    frame.addRoundedBox([0, -5.82, -2.25], [2.6, 0.09, 0.42], 0.3, SEAT);           // bench at the back
    glass.addRoundedBox([0, -4.55, 0], [2.9, 2.1, 5.1], 0.15, GLASS);
}

// Where your feet go on a chair or in a gondola cabin (in its own space)
function riderPosition(line: LiftLine): pc.Vec3 {
    return line.kind === 'gondola' ? GONDOLA_RIDER : RIDER_POSITION;
}

// See-through glass for the cabins
let glassMaterial: pc.StandardMaterial | null = null;
function getGlassMaterial(): pc.StandardMaterial {
    if (!glassMaterial) {
        glassMaterial = makeMaterial(new pc.Color(0.35, 0.45, 0.55), 92);
        glassMaterial.opacity = 0.5;
        glassMaterial.blendType = pc.BLEND_NORMAL;
        glassMaterial.depthWrite = false;
        glassMaterial.update();
    }
    return glassMaterial;
}

// Tinted plastic for the chair bubbles (seen from inside too)
let bubbleMaterial: pc.StandardMaterial | null = null;
function getBubbleMaterial(): pc.StandardMaterial {
    if (!bubbleMaterial) {
        // (smoked: a little dark and blue, and glossy)
        bubbleMaterial = makeMaterial(new pc.Color(0.24, 0.3, 0.4), 95);
        bubbleMaterial.opacity = 0.42;
        bubbleMaterial.blendType = pc.BLEND_NORMAL;
        bubbleMaterial.depthWrite = false;
        bubbleMaterial.cull = pc.CULLFACE_NONE;
        bubbleMaterial.update();
    }
    return bubbleMaterial;
}

// The box on the cable that holds a T-bar or platter (the pole is drawn separately)
function buildHangerTop(b: MeshBuilder) {
    b.addRoundedBox([0, -0.05, 0], [0.12, 0.16, 0.32], 0.3, DARK);
    b.addRoundedBox([0, -0.38, 0], [0.24, 0.5, 0.24], 0.3, RED);
}

// The pole and the bar at its end: 1 m long (stretched to the length needed)
function buildHangerPole(b: MeshBuilder) {
    b.addBeam([0, 0, 0], [0, -1, 0], 0.025, STEEL, 6);
}

function buildHangerBar(b: MeshBuilder, kind: Kind) {
    if (kind === 'platter') {
        b.addCylinder(0, -0.04, 0, 0.17, 0.05, 14, DARK);
    } else {
        // the T: a bar for two people, across the track
        b.addBeam([-0.55, 0, 0], [0.55, 0, 0], 0.035, YELLOW, 8);
        b.addBeam([-0.55, 0, 0], [-0.58, 0, -0.08], 0.03, DARK, 6);
        b.addBeam([0.55, 0, 0], [0.58, 0, -0.08], 0.03, DARK, 6);
    }
}

const RETRACTED_POLE = 1.6;         // an empty bar hangs this far under the cable

function buildEmptyHanger(b: MeshBuilder, kind: Kind) {
    buildHangerTop(b);
    b.addBeam([0, -0.6, 0], [0, -0.6 - RETRACTED_POLE, 0], 0.025, STEEL, 6);
    b.transform = new pc.Mat4().setTranslate(0, -0.6 - RETRACTED_POLE, 0);
    buildHangerBar(b, kind);
    b.transform = null;
}

// The stations' surfaces: the lifts' plain colours, and where a colour
// is a building's (concrete, wood, glass, roof) the detail real ones
// have, worked out from where on the wall it is (so no textures needed):
//   - concrete: the formwork's panel joints and board marks, rain
//     streaks down from the top, darker splashes near the ground
//   - wood: vertical boards, each a little different, with grain
//   - glass: window frames, the sky and the snow reflected in the panes
//   - roofs: the metal's standing seams
const BUILDING_SURFACES = `
uniform vec3 material_diffuse;
float bHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), f.x), mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float bIs(vec3 c, vec3 ref) { return 1.0 - step(0.01, distance(c, ref / 255.0)); }
// a thin line every \`every\` metres (soft-edged, fading where it'd shimmer)
float bLine(float x, float every, float width) {
    float d = abs(fract(x / every + 0.5) - 0.5) * every;
    float w = fwidth(x);
    return (1.0 - smoothstep(width * 0.5, width * 0.5 + w, d)) * (1.0 - smoothstep(width, width * 4.0, w));
}
void getAlbedo() {
    vec3 c = saturate(vVertexColor.rgb);
    vec3 col = c;
    vec3 n = normalize(vNormalW);
    vec3 p = vPositionW;
    float along = abs(n.x) > abs(n.z) ? p.z : p.x;      // (along the wall)
    float wall = 1.0 - smoothstep(0.4, 0.75, abs(n.y));
    float concrete = bIs(c, vec3(${CONCRETE.join('.0, ')}.0));
    float wood = bIs(c, vec3(${WOOD.join('.0, ')}.0));
    float glass = bIs(c, vec3(${GLASS.join('.0, ')}.0));
    float roof = bIs(c, vec3(${ROOF.join('.0, ')}.0));
    if (concrete > 0.5) {
        float tone = 0.9 + 0.12 * bNoise(p.xz * 0.4 + p.y * 0.3);
        float streaks = mix(1.0, 0.82 + 0.18 * bNoise(vec2(along * 2.3, p.y * 0.12)), wall);
        float joints = max(bLine(along, 2.4, 0.025), bLine(p.y, 1.2, 0.025)) * wall;
        float boards = bLine(p.y, 0.15, 0.012) * wall;
        float grime = 1.0 - 0.08 * wall * bNoise(vec2(along * 0.7, p.y * 1.5));
        // (real concrete is a mid grey, a little warm: the plain colour
        // reads almost white in the mountain sun)
        col *= 0.8 * tone * streaks * (1.0 - 0.25 * joints) * (1.0 - 0.06 * boards) * grime;
    } else if (wood > 0.5) {
        float board = floor(along / 0.16);
        float shade = 0.82 + 0.3 * bHash(vec2(board, 3.7));
        float grain = 0.9 + 0.1 * bNoise(vec2(along * 45.0, p.y * 1.6 + board * 7.0));
        float seam = bLine(along, 0.16, 0.012) * wall;
        col *= mix(1.0, shade * grain, wall) * (1.0 - 0.45 * seam);
    } else if (glass > 0.5) {
        // the frames: a dark mullion every 1.5 m, a rail across
        float frame = max(bLine(along, 1.5, 0.07), bLine(p.y, 1.5, 0.06)) * wall;
        // the panes reflect: sky when you look up into them, the bright
        // snow when you look down
        vec3 v = normalize(view_position - p);
        vec3 r = reflect(-v, n);
        vec3 sky = mix(vec3(0.55, 0.6, 0.62), vec3(0.32, 0.45, 0.62), smoothstep(0.0, 0.5, r.y));
        float fresnel = 0.25 + 0.6 * pow(1.0 - max(dot(v, n), 0.0), 3.0);
        vec3 pane = mix(c * 0.7, sky, fresnel);
        col = mix(pane, vec3(0.13, 0.135, 0.14), frame);
    } else if (roof > 0.5) {
        float seam = bLine(along, 0.5, 0.03);
        col *= (1.0 + 0.25 * seam) * (0.92 + 0.12 * bNoise(p.xz * 0.3));
    }
    dAlbedo = material_diffuse.rgb * col;
}
`;
const BUILDING_GLOSS = `
uniform float material_gloss;
void getGlossiness() {
    vec3 c = saturate(vVertexColor.rgb);
    dGlossiness = material_gloss;
    if (distance(c, vec3(${GLASS.join('.0, ')}.0) / 255.0) < 0.01) dGlossiness = 0.92;
    else if (distance(c, vec3(${CONCRETE.join('.0, ')}.0) / 255.0) < 0.01) dGlossiness = 0.18;
    else if (distance(c, vec3(${WOOD.join('.0, ')}.0) / 255.0) < 0.01) dGlossiness = 0.22;
    else if (distance(c, vec3(${ROOF_SNOW.join('.0, ')}.0) / 255.0) < 0.01) dGlossiness = 0.3;
    dGlossiness += 0.0000001;
}
`;

let stationMaterialMade: pc.StandardMaterial | null = null;
function stationMaterial(): pc.StandardMaterial {
    if (stationMaterialMade) return stationMaterialMade;
    const material = liftMaterial.clone();
    const chunks = material.getShaderChunks(pc.SHADERLANGUAGE_GLSL);
    chunks.set('diffusePS', BUILDING_SURFACES);
    chunks.set('glossPS', BUILDING_GLOSS);
    material.shaderChunksVersion = '2.8';
    material.update();
    stationMaterialMade = material;
    return material;
}

function makeEntity(name: string, mesh: pc.Mesh, material: pc.Material, shadows: boolean): pc.Entity {
    const entity = new pc.Entity(name);
    entity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(mesh, material)],
        castShadows: shadows,
        receiveShadows: true
    });
    app.root.addChild(entity);
    return entity;
}

// ---------- THE LIFTS ----------

export class ResortLifts {
    private readonly ground: ResortGround;
    private readonly lines: LiftLine[] = [];
    private readonly accesses: Access[] = [];
    private readonly nets: NetSegment[] = [];
    private carpet: Access | null = null;   // the carpet you are on
    private carpetChair = -1;               // the chair it is timing you for
    // queueing at a chairlift and its gates (see THE QUEUE AND THE GATES)
    private queues: QueueLink | null = null;
    private walkIn: { access: Access; lane: number; through: boolean } | null = null;
    private queuedAt: Access | null = null;
    // (in the queue at a lift without gates: a gondola, a cable car, a drag lift)
    private queuedLine: LiftLine | null = null;
    private keepOutLine: LiftLine | null = null;     // (just left its queue: not straight back in)
    private keepOut: Access | null = null;  // left its queue: not again until you've skied off
    private queueBrakeWas = false;
    private doorMesh: pc.Mesh | null = null;
    private carpetMaterial!: pc.StandardMaterial;
    private beltOffset = 0;
    private beltSpeed = CARPET_SPEED;
    private readonly beltScroll = new pc.Vec2();

    // riding
    private ride: LiftLine | null = null;
    private mover = -1;             // which chair/bar you are on
    private waiting = false;        // at the loading spot, waiting for it
    private boardWasPressed = false;
    private readonly italian = new Map<LiftLine, boolean>();
    private readonly hours = new Map<LiftLine, Hours>();
    private hint = '';
    private skipPhase: 'none' | 'out' | 'black' | 'in' = 'none';
    private skipTimer = 0;

    // the bar you hold on a T-bar (drawn on its own: it stretches)
    private readonly riderHanger = new pc.Entity('Your T-bar');
    // your own chair (the bar and the bubble move on it)
    private readonly riderChair = new pc.Entity('Your chair');
    private readonly riderChairBar = new pc.Entity('safety bar');
    private readonly riderChairBubble = new pc.Entity('bubble');
    private readonly riderChairRim = new pc.Entity('bubble frame');
    private riderChairSeats = 0;
    private chairParts: (seats: number) => { chair: pc.Mesh; bar: pc.Mesh; bubble: pc.Mesh; rim: pc.Mesh } = () => { throw new Error('lifts not built'); };
    private barAngle = BAR_UP;
    private bubbleAngle = BUBBLE_OPEN;
    private bubbleClosed = false;
    private brakeWasPressed = false;
    private frameDt = 1 / 60;
    private readonly riderPole: pc.Entity;
    private readonly riderBar: pc.Entity;
    private riderBarKind: Kind = 'tbar';

    private readonly point: RopePoint = { x: 0, y: 0, z: 0, heading: 0 };
    private readonly matrix = new pc.Mat4();
    private readonly rotation = new pc.Quat();
    private readonly position = new pc.Vec3();

    constructor(ground: ResortGround) {
        this.ground = ground;
        const g = ground.resort.terrain;
        const maxX = g.minX + (g.columns - 1) * g.spacing, maxZ = g.minZ + (g.rows - 1) * g.spacing;
        const inside = ([x, z]: [number, number]) => x > g.minX + 50 && x < maxX - 50 && z > g.minZ + 50 && z < maxZ - 50;

        const device = app.graphicsDevice;
        const meshes = new Map<string, pc.Mesh>();
        const riderMeshes = new Map<string, pc.Mesh>();
        const moverMesh = (kind: Kind, seats: number, bubble = false): pc.Mesh => {
            const key = `${kind}${seats}${bubble ? 'b' : ''}`;
            let mesh = meshes.get(key);
            if (!mesh) {
                const b = new MeshBuilder();
                if (kind === 'chair') buildChair(b, seats, true, bubble); else buildEmptyHanger(b, kind);
                mesh = b.toMesh(device);
                meshes.set(key, mesh);
            }
            return mesh;
        };

        const bubbleMesh = (seats: number, degrees: number): pc.Mesh => {
            const key = `bubble${seats}/${degrees}`;
            let mesh = meshes.get(key);
            if (!mesh) {
                const b = new MeshBuilder();
                if (degrees) b.transform = swung(BUBBLE_PIVOT_Y, BUBBLE_PIVOT_Z, degrees);
                else b.transform = new pc.Mat4();
                buildChairBubble(b, seats);
                mesh = b.toMesh(device);
                meshes.set(key, mesh);
            }
            return mesh;
        };
        this.chairParts = (seats: number) => {
            const key = `rider${seats}`;
            let mesh = meshes.get(key);
            if (!mesh) {
                const b = new MeshBuilder(); buildChair(b, seats, false);
                mesh = b.toMesh(device);
                meshes.set(key, mesh);
                const bar = new MeshBuilder(); buildChairBar(bar, seats);
                meshes.set(`bar${seats}`, bar.toMesh(device));
                const rim = new MeshBuilder();
                rim.transform = new pc.Mat4();
                buildBubbleRim(rim, seats);
                meshes.set(`rim${seats}`, rim.toMesh(device));
            }
            return { chair: mesh, bar: meshes.get(`bar${seats}`)!, bubble: bubbleMesh(seats, 0), rim: meshes.get(`rim${seats}`)! };
        };

        const netBuilder = new MeshBuilder();
        const beltBuilder = new MeshBuilder();
        let gondolaMeshes: pc.Mesh[] | undefined;
        // towers and stations, in squares (so only those near you are drawn)
        const cells = new Map<string, MeshBuilder>();
        const cellAt = (x: number, z: number): MeshBuilder => {
            const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
            let b = cells.get(key);
            if (!b) { b = new MeshBuilder(); cells.set(key, b); }
            return b;
        };

        const mapped: { lift: Lift; kind: Kind }[] = [];
        for (const lift of ground.resort.lifts) {
            const kind: Kind | null =
                lift.type === 'chair_lift' ? 'chair' :
                lift.type === 't-bar' || lift.type === 'drag_lift' || lift.type === 'j-bar' ? 'tbar' :
                lift.type === 'platter' ? 'platter' :
                lift.type === 'gondola' || lift.type === 'mixed_lift' ? 'gondola' :
                lift.type === 'cable_car' ? 'tram' : null;
            if (!kind || lift.underground || lift.points.length < 2) continue;
            // out of service ("stillgelegt" / "disused"): no longer there to ride
            if (/stillgelegt|disused|abandoned/i.test(lift.name)) continue;
            if (!inside(lift.points[0] as [number, number]) || !inside(lift.points[lift.points.length - 1] as [number, number])) continue;
            const line = new LiftLine(lift, kind, ground);
            if (line.length < 60) continue;
            this.lines.push(line);
            mapped.push({ lift, kind });
        }
        // (two lifts that end at the same spot on the map: their stations
        // stand side by side. Each station's door goes where the snow is
        // nearest to its floor)
        planStations(this.lines, stationSize, ground, (i, moves) => {
            const { lift, kind } = mapped[i];
            return this.lines[i] = new LiftLine(lift, kind, ground, moves);
        });
        // (all the lines are known before any is built: a station shared
        // by two lifts must not put its columns in the other's way in)
        stationIsClear = (x, z, own) => !this.lines.some(other => other !== own && inLoadingArea(other, x, z));

        for (const line of this.lines) {
            const kind = line.kind;

            // towers and stations
            for (const support of line.supports) {
                if (!support.tower) continue;
                const p = line.at(support.a, 0);
                buildTower(cellAt(p.x, p.z), line, support, ground);
            }
            const bottom = cellAt(line.bx, line.bz);
            const topPoint = line.at(line.length, 0);
            if (line.spec.enclosed) {
                const { back, front, width } = stationSize(line), w = width / 2;
                for (const [from, to] of [[-back, front], [line.length - front, line.length + back]]) {
                    addSolid([[from, -w], [from, w], [to, w], [to, -w]].map(([along, side]) => { const p = line.at(along, side); return [p.x, p.z]; }));
                }
            }
            buildStation(bottom, line, false, ground);
            buildStation(cellAt(topPoint.x, topPoint.z), line, true, ground);
            if (kind === 'chair') this.buildAccess(line, bottom, netBuilder, beltBuilder);
            else this.buildEntrance(line, bottom, netBuilder);

            line.movers = new pc.Entity(`${line.name} cabins`);
            app.root.addChild(line.movers);
            if (kind === 'tram') {
                this.buildTram(line);
                continue;
            }

            // the rope loop (extra points round the wheels, so they are round)
            const smooth: Vec3Tuple[] = [];
            const step = 8;
            for (let s = 0; s < line.loop; s += 0.5) {
                const L = line.length, arc = Math.PI * line.gauge / 2;
                const nearWheel = (s > L - 1 && s < L + arc + 1) || s > 2 * L + arc - 1 || s < 1;
                if (!nearWheel && s % step !== 0) continue;
                line.ropePoint(s, this.point);
                smooth.push([this.point.x, this.point.y, this.point.z]);
            }
            const rope = new MeshBuilder();
            rope.addTube(smooth, line.spec.seated ? 0.04 : 0.022, 5, undefined, true);
            makeEntity(`${line.name} rope`, rope.toMesh(device), ropeMaterial, false);

            // chairs, cabins or bars: one mesh drawn many times
            line.matrices = new Float32Array(line.count * 16);
            line.buffer = new pc.VertexBuffer(device, pc.VertexFormat.getDefaultInstancingFormat(device), line.count,
                { usage: pc.BUFFER_DYNAMIC, data: line.matrices });
            const instances: pc.MeshInstance[] = [];
            if (kind === 'gondola') {
                const cabin = gondolaMeshes ??= (() => {
                    const frame = new MeshBuilder(), glass = new MeshBuilder();
                    buildGondolaCabin(frame, glass);
                    return [frame.toMesh(device), glass.toMesh(device)];
                })();
                instances.push(new pc.MeshInstance(cabin[0], liftMaterial), new pc.MeshInstance(cabin[1], getGlassMaterial()));
            } else {
                instances.push(new pc.MeshInstance(moverMesh(kind, line.seats, line.bubble), liftMaterial));
                if (line.bubble) instances.push(new pc.MeshInstance(bubbleMesh(line.seats, BUBBLE_OPEN), getBubbleMaterial()));
            }
            for (const instance of instances) {
                instance.setInstancing(line.buffer, true);
                instance.instancingCount = 0;       // (nothing drawn until it's placed near the camera: placeMovers)
                instance.cull = false;
            }
            line.movers.addComponent('render', { meshInstances: instances, castShadows: line.spec.seated });
            if (kind === 'chair' || kind === 'gondola') this.buildRiders(line, device, riderMeshes);
        }

        const buildings = stationMaterial();
        // (from further than this a pylon or a station is a speck a pixel or
        // two high; every lift on the mountain at once cost a fifth of the picture)
        for (const [key, b] of cells) drawOnlyWhenSeen(makeEntity(`Lift structures ${key}`, b.toMesh(device), buildings, true), STRUCTURES_WITHIN);

        // the netting and the carpets
        const netMaterial = makeMaterial(new pc.Color(1, 1, 1), 15);
        const netTexture = createNetTexture();
        netMaterial.diffuseMap = netTexture;
        netMaterial.opacityMap = netTexture;
        netMaterial.opacityMapChannel = 'a';
        netMaterial.alphaTest = 0.4;
        netMaterial.alphaToCoverage = true;
        netMaterial.cull = pc.CULLFACE_NONE;
        netMaterial.twoSidedLighting = true;
        netMaterial.update();
        this.carpetMaterial = makeMaterial(new pc.Color(1, 1, 1), 35);
        this.carpetMaterial.diffuseMap = createBeltTexture();
        this.carpetMaterial.update();
        if (netBuilder.vertexCount > 0) makeEntity('Lift netting', netBuilder.toMesh(device), netMaterial, true);
        if (beltBuilder.vertexCount > 0) makeEntity('Loading carpets', beltBuilder.toMesh(device), this.carpetMaterial, false);

        // your own T-bar: the box on the cable, a pole that stretches, the bar
        const top = new MeshBuilder(); buildHangerTop(top);
        const pole = new MeshBuilder(); buildHangerPole(pole);
        this.riderHanger.addComponent('render', { meshInstances: [new pc.MeshInstance(top.toMesh(device), liftMaterial)] });
        this.riderPole = new pc.Entity('pole');
        this.riderPole.addComponent('render', { meshInstances: [new pc.MeshInstance(pole.toMesh(device), liftMaterial)] });
        this.riderBar = new pc.Entity('bar');
        this.setRiderBar('tbar');
        this.riderHanger.addChild(this.riderPole);
        this.riderHanger.addChild(this.riderBar);
        this.riderHanger.enabled = false;
        app.root.addChild(this.riderHanger);
        this.riderChair.addChild(this.riderChairBar);
        this.riderChair.addChild(this.riderChairBubble);
        this.riderChairBubble.addChild(this.riderChairRim);
        this.riderChairBar.setLocalPosition(CHAIR_CENTRE, BAR_HINGE_Y, BAR_HINGE_Z);
        this.riderChairBubble.setLocalPosition(CHAIR_CENTRE, BUBBLE_PIVOT_Y, BUBBLE_PIVOT_Z);
        this.riderChair.enabled = false;
        app.root.addChild(this.riderChair);

        console.log(`ALPINE: ${this.lines.length} lifts: ${(['chair', 'gondola', 'tram', 'tbar', 'platter'] as Kind[]).map(k => `${this.lines.filter(l => l.kind === k).length} ${SPECS[k].typeName.toLowerCase()}`).join(', ')}`);
    }

    // A cable car's ropes (two track ropes each side, not a loop) and its two cabins
    private buildTram(line: LiftLine) {
        const device = app.graphicsDevice;
        const half = line.gauge / 2;
        const rope = new MeshBuilder();
        for (const side of [-half, half]) {
            for (const offset of [-0.45, 0.45]) {
                const path: Vec3Tuple[] = [];
                for (let a = -2; a <= line.length + 2; a += Math.min(10, line.length / 40)) {
                    const p = line.at(Math.max(0, Math.min(line.length, a)), side + offset);
                    path.push([p.x, line.ropeY(Math.max(0, Math.min(line.length, a))) + 0.35, p.z]);
                }
                rope.addTube(path, 0.05, 5);
            }
        }
        makeEntity(`${line.name} ropes`, rope.toMesh(device), ropeMaterial, false);

        const frame = new MeshBuilder(), glass = new MeshBuilder();
        buildTramCabin(frame, glass);
        const frameMesh = frame.toMesh(device), glassMesh = glass.toMesh(device);
        for (let i = 0; i < 2; i++) {
            const cabin = new pc.Entity(`${line.name} cabin ${i + 1}`);
            cabin.addComponent('render', {
                meshInstances: [new pc.MeshInstance(frameMesh, liftMaterial), new pc.MeshInstance(glassMesh, getGlassMaterial())],
                castShadows: true
            });
            line.movers.addChild(cabin);
            line.cabins.push(cabin);
        }
    }

    private tramMatrix(line: LiftLine, cabin: number): pc.Mat4 {
        const a = line.tramAt(cabin, line.travel);
        const p = line.at(a, cabin === 0 ? line.gauge / 2 : -line.gauge / 2);
        this.position.set(p.x, line.ropeY(a), p.z);
        this.rotation.setFromEulerAngles(0, line.heading, 0);
        return this.matrix.setTRS(this.position, this.rotation, pc.Vec3.ONE);
    }

    private placeTram(line: LiftLine) {
        for (let i = 0; i < 2; i++) {
            this.tramMatrix(line, i);
            line.cabins[i].setPosition(this.position);
            line.cabins[i].setRotation(this.rotation);
        }
    }

    // Where you step out of a cable car or gondola's top station (as getOff
    // puts you), the line's direction there, and how far along the wall
    // (up the line) there's room for another door; null if there's no such lift
    topExit(name: RegExp): { x: number; z: number; dirX: number; dirZ: number; rightX: number; rightZ: number; wall: number; beside: number } | null {
        const line = this.lines.find(l => l.spec.enclosed && name.test(l.name));
        if (!line) return null;
        const { along, side, wall } = line.doors![1];
        const p = line.at(along, side * (wall + 3));
        // (another door in that wall: 6 m further down the line, if the hall is long enough)
        const beside = line.length - along + 6 < stationSize(line).front - 2 ? -6 : 6;
        return { x: p.x, z: p.z, dirX: line.dirX, dirZ: line.dirZ, rightX: side * line.rightX, rightZ: side * line.rightZ, wall, beside };
    }

    // How wide a gondola or cable car station building is
    private stationWidth(line: LiftLine): number {
        return stationSize(line).width;
    }

    // A spot `out` metres in front of a station's door (from the foot of its steps)
    private atDoor(line: LiftLine, top: boolean, out: number): { x: number; z: number } {
        const { along, side, wall, steps } = line.doors![top ? 1 : 0];
        return line.at(along, side * (wall + steps + out));
    }

    // How high the way through a station's door is at a spot: the landing
    // inside, then down the steps (null: past them, on the snow)
    doorHeight(line: LiftLine, top: boolean, x: number, z: number): number | null {
        const door = line.doors![top ? 1 : 0], here = this.toStation(line, x, z);
        const out = here.out * door.side - door.wall;
        if (out > door.steps || out < -4 || Math.abs(here.along - door.along) > 5) return null;
        return door.entry - (door.steps > 0 ? Math.max(0, out) / door.steps * (door.entry - door.snow) : 0);
    }

    // Is this spot part of a lift station or its loading area? The map
    // data also has the real station halls as ordinary buildings; the
    // village leaves those out so they don't wall in our own stations.
    keepsClear(x: number, z: number): boolean {
        for (const line of this.lines) {
            const dx = x - line.bx, dz = z - line.bz;
            const along = dx * line.dirX + dz * line.dirZ;
            const out = dx * line.rightX + dz * line.rightZ;
            const deep = line.spec.stationLength + 16;          // up into the line
            const doors = line.doors;
            const wide = line.spec.enclosed ? this.stationWidth(line) / 2 + 8 : 16;
            // the bottom: station, plus the carpet, gates and net funnel
            // out on the up-rope side of a chairlift
            // (the entrances: a chairlift's funnel, a gondola's queue lane
            // out from its door, a drag lift's corridor up to the track)
            const farOut = line.kind === 'chair' ? 36 : doors ? doors[0].wall + doors[0].steps + 26 : wide;
            const behind = line.spec.enclosed || line.kind === 'chair' ? -14 : -26;
            const doorOut = doors ? out * doors[0].side : out;
            if (along > behind && along < deep && doorOut > -wide && doorOut < farOut) return true;
            // the top: station and the space to ski away
            if (along > line.length - deep && along < line.length + 14 && out * (doors?.[1].side ?? 1) > -wide && out * (doors?.[1].side ?? 1) < wide + (doors?.[1].steps ?? 0)) return true;
        }
        return false;
    }

    // Where to press E: at a station building's door, or the loading spot
    private boardingSpot(line: LiftLine): { x: number; z: number } {
        if (line.spec.enclosed) return this.atDoor(line, false, 2);
        return this.loadingSpot(line);
    }

    private setRiderBar(kind: Kind) {
        this.riderBarKind = kind;
        if (this.riderBar.render) this.riderBar.removeComponent('render');
        this.riderBar.addComponent('render', { meshInstances: [new pc.MeshInstance(this.barMesh(kind), liftMaterial)] });
    }

    // (one of each kind, yours and everyone else's)
    private readonly barMeshes = new Map<Kind, pc.Mesh>();
    private barMesh(kind: Kind): pc.Mesh {
        let mesh = this.barMeshes.get(kind);
        if (!mesh) {
            const bar = new MeshBuilder(); buildHangerBar(bar, kind);
            mesh = bar.toMesh(app.graphicsDevice);
            mesh.incRefCount();
            this.barMeshes.set(kind, mesh);
        }
        return mesh;
    }

    // ---------- THE ACCESS AREA (chairlifts) ----------
    // Positions in the station's own directions: `along` = up the lift
    // line from the bottom wheel, `out` = sideways towards the outside
    // of the up-going chairs.

    private toStation(line: LiftLine, x: number, z: number): { along: number; out: number } {
        const dx = x - line.bx, dz = z - line.bz;
        return { along: dx * line.dirX + dz * line.dirZ, out: dx * line.rightX + dz * line.rightZ };
    }

    private worldPoint(line: LiftLine, along: number, out: number, height: number): Vec3Tuple {
        const p = line.at(along, out);
        return [p.x, this.ground.surfaceHeight(p.x, p.z) + height, p.z];
    }

    private buildAccess(line: LiftLine, solid: MeshBuilder, net: MeshBuilder, belt: MeshBuilder) {
        const spot = this.loadingSpot(line);
        const load = this.toStation(line, spot.x, spot.z);
        const access: Access = {
            line, loadAlong: load.along, loadOut: load.out,
            carpetStart: 0.4, carpetEnd: load.along + 0.3, gateOut: load.out + GATE_GAP,
            lanes: [], doors: []
        };
        this.accesses.push(access);
        const { loadOut, carpetStart, carpetEnd, gateOut } = access;
        const wp = (along: number, out: number, height: number) => this.worldPoint(line, along, out, height);

        // --- the moving carpet ---
        const half = CARPET_WIDTH / 2;
        const rows = Math.ceil(carpetEnd - carpetStart);
        belt.addSurface(rows, 1, (row, column) => {
            const along = carpetStart + (carpetEnd - carpetStart) * (row / rows);
            return wp(along, loadOut + (column ? half : -half), CARPET_HEIGHT);
        }, {
            uv: (row, column) => [column, (row / rows) * (carpetEnd - carpetStart) / 0.5],
            facing: [0, 1, 0]
        });
        for (const side of [-1, 1]) {
            const out = loadOut + side * (half + 0.08);
            solid.addTube([wp(carpetStart - 0.3, out, 0), wp(carpetStart, out, CARPET_HEIGHT + 0.02), wp(carpetEnd, out, CARPET_HEIGHT + 0.02)], 0.07, 6, YELLOW);
        }
        solid.addSurface(1, 1, (row, column) => wp(carpetStart - (row ? 0 : 0.45), loadOut + (column ? half : -half), row ? CARPET_HEIGHT : 0),
            { color: () => STEEL, facing: [0, 1, 0] });

        // --- access gates between the funnel and the carpet: a lane for
        // each person in a row of the queue, a door in each that opens
        // when it reads your pass; netting either side of them ---
        const gateFrom = carpetStart, gateTo = carpetEnd - 0.4;
        const middle = (gateFrom + gateTo) / 2;
        const first = middle - (GATE_LANES / 2) * GATE_LANE;
        for (let k = 0; k <= GATE_LANES; k++) this.addGatePost(solid, line, first + k * GATE_LANE, gateOut);
        for (let k = 0; k < GATE_LANES; k++) {
            const hinge = first + k * GATE_LANE + GATE_POST_HALF;
            access.lanes.push(first + (k + 0.5) * GATE_LANE);
            access.doors.push(this.makeDoor(line, hinge, gateOut));
        }
        this.addNet(line, net, solid, gateFrom - 0.4, gateOut, first - GATE_POST_HALF, gateOut);
        this.addNet(line, net, solid, first + GATE_LANES * GATE_LANE + GATE_POST_HALF, gateOut, gateTo + 0.4, gateOut);

        // --- a blue lift sign over the gates ---
        const signOut = gateOut + 0.6;
        for (const along of [gateFrom - 0.4, gateTo + 0.4]) {
            solid.addBeam(wp(along, signOut, -0.2), wp(along, signOut, 3.0), 0.05, POST, 8);
        }
        const signA = wp(gateFrom - 0.4, signOut, 2.45), signB = wp(gateTo + 0.4, signOut, 2.45);
        const ox = line.rightX, oz = line.rightZ;
        solid.addSurface(1, 1, (row, column) => {
            const p = column ? signB : signA;
            return [p[0] + ox * 0.06, p[1] + (row ? 0.38 : -0.38), p[2] + oz * 0.06];
        }, { color: () => SIGN_BLUE, facing: [ox, 0, oz] });
        solid.addBeam([signA[0] + ox * 0.08, signA[1] - 0.2, signA[2] + oz * 0.08],
            [signB[0] + ox * 0.08, signB[1] - 0.2, signB[2] + oz * 0.08], 0.03, [235, 238, 240], 6);

        // --- safety netting: behind the carpet, and a funnel to the piste ---
        this.addNet(line, net, solid, gateFrom - 0.4, gateOut, gateFrom - 0.4, loadOut - half - 0.6);
        const funnel = 38 * Math.PI / 180;
        this.addNet(line, net, solid, gateTo + 0.4, gateOut, gateTo + 0.4 + Math.sin(funnel) * 26, gateOut + Math.cos(funnel) * 26);
        this.addNet(line, net, solid, gateFrom - 0.4, gateOut, gateFrom - 0.4 - Math.sin(funnel) * 18, gateOut + Math.cos(funnel) * 18);
    }

    // ---------- THE ENTRANCES (all the other lifts) ----------
    // Real lifts are entered through ticket gates, with netting to keep
    // the queue in a lane:
    //   - gondolas and cable cars: a lane out from the station's door,
    //     turnstiles part way along, a sign over it, a wide mouth
    //   - T-bars and platters: a narrow corridor along the uphill track
    //     to where the bar is taken, turnstiles, a wide mouth
    private buildEntrance(line: LiftLine, solid: MeshBuilder, net: MeshBuilder) {
        const funnel = 40 * Math.PI / 180;
        if (line.spec.enclosed) {
            const { along: door, wall, side: way, steps } = line.doors![0];
            const lane = 1.6, inner = way * (wall + steps + 0.3), outer = way * (wall + steps + 12);
            for (const side of [-1, 1]) {
                this.addNet(line, net, solid, door + side * lane, inner, door + side * lane, outer);
                this.addNet(line, net, solid, door + side * lane, outer,
                    door + side * (lane + Math.sin(funnel) * 10), outer + way * Math.cos(funnel) * 10);
            }
            const gates = way * (wall + steps + 2.1);
            for (const along of [door - lane + 0.2, door, door + lane - 0.2]) this.addGatePost(solid, line, along, gates);
            this.addLiftSign(solid, line, door - lane - 0.3, door + lane + 0.3, gates + way * 0.3, way);
        } else {
            const track = line.gauge / 2, load = line.loadAt;
            const inner = track - 1.1, outer = track + 1.2, back = -6;
            this.addNet(line, net, solid, load - 1, inner, back, inner);
            this.addNet(line, net, solid, load - 1, outer, back, outer);
            this.addNet(line, net, solid, back, inner, back - Math.cos(funnel) * 9, inner - Math.sin(funnel) * 9);
            this.addNet(line, net, solid, back, outer, back - Math.cos(funnel) * 9, outer + Math.sin(funnel) * 9);
            const gates = back + 2.5;
            for (const out of [inner + 0.2, outer - 0.2]) this.addGatePost(solid, line, gates, out);
            this.addLiftSign(solid, line, gates, gates, track, 0, outer + 0.5, inner - 0.5);
        }
    }

    // A ticket gate: a steel post with a card reader and a green light
    private addGatePost(solid: MeshBuilder, line: LiftLine, along: number, out: number) {
        const base = line.at(along, out);
        placed(solid, base.x, this.ground.surfaceHeight(base.x, base.z), base.z, line.heading, () => {
            solid.addRoundedBox([0, 0.55, 0], [0.32, 1.1, 0.42], 0.15, STEEL);
            solid.addRoundedBox([0, 1.12, 0], [0.36, 0.08, 0.46], 0.3, POST);
            solid.addRoundedBox([0, 1.0, 0], [0.34, 0.16, 0.2], 0.2, POST);          // card reader
            solid.addEllipsoid([0, 1.19, 0.1], [0.05, 0.04, 0.05], { color: GREEN_LIGHT });
        });
    }

    // A gate's door: a steel frame with a padded bar, hinged at `hinge`
    private makeDoor(line: LiftLine, hinge: number, out: number): GateDoor {
        if (!this.doorMesh) {
            // (along +x from the hinge; one mesh for every door)
            const b = new MeshBuilder();
            const L = GATE_DOOR;
            b.addBeam([0.02, 0.45, 0], [L, 0.45, 0], 0.022, STEEL, 8);
            b.addBeam([0.02, 0.92, 0], [L, 0.92, 0], 0.03, [40, 42, 46], 8);
            b.addBeam([L, 0.43, 0], [L, 0.94, 0], 0.022, STEEL, 8);
            b.addBeam([0.02, 0.3, 0], [0.02, 1.0, 0], 0.03, STEEL, 8);
            b.addRoundedBox([L * 0.55, 0.68, 0], [L * 0.8, 0.4, 0.025], 0.01, [205, 210, 214]);
            this.doorMesh = b.toMesh(app.graphicsDevice);
            this.doorMesh.incRefCount();
        }
        const p = line.at(hinge, out);
        const entity = new pc.Entity(`${line.name} gate`);
        entity.addComponent('render', { meshInstances: [new pc.MeshInstance(this.doorMesh, liftMaterial)], castShadows: true });
        entity.setPosition(p.x, this.ground.surfaceHeight(p.x, p.z), p.z);
        // (an entity's yaw h turns its +x to (cos h, -sin h))
        const yaw = (x: number, z: number) => Math.atan2(-z, x) * 180 / Math.PI;
        const shutYaw = yaw(line.dirX, line.dirZ), openYaw = yaw(-line.rightX, -line.rightZ);
        entity.setEulerAngles(0, shutYaw, 0);
        entity.enabled = false;
        app.root.addChild(entity);
        return { entity, hinge, open: 0, hold: 0, shutYaw, openYaw };
    }

    // A blue lift sign on two posts over the way in. `facing` 1 (-1): it
    // faces out from the line on its right (left: a lane coming from the side); 0: it faces down
    // the line (a corridor coming from below), its posts at outA and outB
    private addLiftSign(solid: MeshBuilder, line: LiftLine, alongA: number, alongB: number, out: number, facing: number, outA = out, outB = out) {
        const wp = (along: number, o: number, height: number) => this.worldPoint(line, along, o, height);
        const a = wp(alongA, outA, 2.45), b = wp(alongB, outB, 2.45);
        solid.addBeam(wp(alongA, outA, -0.2), wp(alongA, outA, 3.0), 0.05, POST, 8);
        solid.addBeam(wp(alongB, outB, -0.2), wp(alongB, outB, 3.0), 0.05, POST, 8);
        const nx = facing ? facing * line.rightX : -line.dirX, nz = facing ? facing * line.rightZ : -line.dirZ;
        solid.addSurface(1, 1, (row, column) => {
            const p = column ? b : a;
            return [p[0] + nx * 0.06, p[1] + (row ? 0.38 : -0.38), p[2] + nz * 0.06];
        }, { color: () => SIGN_BLUE, facing: [nx, 0, nz] });
        solid.addBeam([a[0] + nx * 0.08, a[1] - 0.2, a[2] + nz * 0.08], [b[0] + nx * 0.08, b[1] - 0.2, b[2] + nz * 0.08], 0.03, [235, 238, 240], 6);
    }

    // A run of netting on posts, following the ground
    private addNet(line: LiftLine, net: MeshBuilder, posts: MeshBuilder, fromAlong: number, fromOut: number, toAlong: number, toOut: number) {
        const length = Math.hypot(toAlong - fromAlong, toOut - fromOut);
        const columns = Math.max(1, Math.ceil(length / 1.0));
        net.addSurface(1, columns, (row, column) => {
            const t = column / columns;
            return this.worldPoint(line, fromAlong + (toAlong - fromAlong) * t, fromOut + (toOut - fromOut) * t, row ? NET_HEIGHT : 0.05);
        }, {
            uv: (row, column) => [(column / columns) * length / 0.8, row ? 0 : 1]
        });
        const count = Math.max(1, Math.round(length / NET_POST_SPACING));
        for (let i = 0; i <= count; i++) {
            const t = i / count;
            const along = fromAlong + (toAlong - fromAlong) * t, out = fromOut + (toOut - fromOut) * t;
            posts.addBeam(this.worldPoint(line, along, out, -0.3), this.worldPoint(line, along, out, NET_HEIGHT + 0.1), 0.03, POST, 6);
        }
        const a = line.at(fromAlong, fromOut), b = line.at(toAlong, toOut);
        this.nets.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
    }

    // Nets: you slide along them instead of going through
    private slideAlongNets() {
        const h = player.heading * Math.PI / 180;
        let vx = Math.sin(h) * player.speed, vz = Math.cos(h) * player.speed;
        let touched = false;
        // (and the gates' doors, while they're shut)
        const doors: NetSegment[] = [];
        for (const access of this.accesses) {
            const line = access.line;
            if (Math.abs(player.x - line.bx) > 40 || Math.abs(player.z - line.bz) > 40) continue;
            for (const door of access.doors) {
                if (door.open > 0.5) continue;
                const a = line.at(door.hinge - GATE_POST_HALF, access.gateOut), b = line.at(door.hinge + GATE_DOOR + GATE_POST_HALF, access.gateOut);
                doors.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
            }
        }
        for (const net of doors.length ? [...this.nets, ...doors] : this.nets) {
            const dx = net.bx - net.ax, dz = net.bz - net.az;
            const length2 = dx * dx + dz * dz;
            const t = Math.max(0, Math.min(1, ((player.x - net.ax) * dx + (player.z - net.az) * dz) / length2));
            const cx = net.ax + dx * t, cz = net.az + dz * t;
            const distance = Math.hypot(player.x - cx, player.z - cz);
            if (distance > 0.45 || distance === 0) continue;
            const nx = (player.x - cx) / distance, nz = (player.z - cz) / distance;
            player.x = cx + nx * 0.45;
            player.z = cz + nz * 0.45;
            const into = vx * nx + vz * nz;
            if (into < 0) { vx -= into * nx; vz -= into * nz; touched = true; }
        }
        if (touched) {
            player.speed = Math.hypot(vx, vz) * 0.92;
            if (player.speed > 0.1) player.heading = Math.atan2(vx, vz) * 180 / Math.PI;
            player.y = this.ground.surfaceHeight(player.x, player.z);
        }
    }

    // Metres chair i still has to go to the loading line (negative = gone past)
    private chairGap(line: LiftLine, i: number): number {
        const gap = ((line.loadAt - line.moverAt(i)) % line.loop + line.loop) % line.loop;
        return gap > line.loop / 2 ? gap - line.loop : gap;
    }

    // The first chair still BEHIND you that the carpet can meet without
    // going faster than its top speed
    private pickChairFor(line: LiftLine, remaining: number): number {
        let best = -1, bestDistance = Infinity;
        for (let i = 0; i < line.count; i++) {
            const distance = this.chairGap(line, i);
            const seconds = distance / line.speed;
            if (distance > remaining + 0.5 && remaining / seconds <= CARPET_MAX_SPEED && distance < bestDistance && !this.queues?.taken(line, i)) {
                best = i;
                bestDistance = distance;
            }
        }
        return best;
    }

    // Gliding through the gates onto a carpet?
    private enterCarpet(pressed: boolean): boolean {
        for (const access of this.accesses) {
            const line = access.line;
            if (Math.abs(player.x - line.bx) > 40 || Math.abs(player.z - line.bz) > 40) continue;
            const here = this.toStation(line, player.x, player.z);
            const onCarpet = here.along > access.carpetStart - 0.2 && here.along < access.carpetEnd &&
                here.out > access.loadOut - CARPET_WIDTH / 2 - 0.2 && here.out < access.gateOut - 0.1;
            if (onCarpet && player.crashTimer <= 0) {
                // (only facing the lift: not backwards, not sideways)
                if (!this.facing(line)) {
                    this.setHint(`TURN AROUND: FACE THE ${line.name} TO GET ON`);
                    return true;
                }
                if (!this.passOk(line, pressed)) return true;
                player.onCarpet = true;
                player.speed = 0;
                player.carvingLean = 0;
                this.carpet = access;
                this.carpetChair = -1;
                return true;
            }
        }
        return false;
    }

    // On the carpet: carried forward, timed to meet the chair
    private updateCarpet(dt: number) {
        const access = this.carpet!;
        const line = access.line;
        const here = this.toStation(line, player.x, player.z);
        const remaining = Math.max(0, access.loadAlong - here.along);
        if (this.carpetChair < 0 || this.chairGap(line, this.carpetChair) < remaining) {
            this.carpetChair = this.pickChairFor(line, remaining);
        }
        const seconds = this.carpetChair >= 0 ? this.chairGap(line, this.carpetChair) / line.speed : Infinity;
        this.beltSpeed = Number.isFinite(seconds) && seconds > 0.02 ? Math.min(CARPET_MAX_SPEED, remaining / seconds) : CARPET_SPEED;
        player.chairWait = Number.isFinite(seconds) ? seconds : 9;

        const along = here.along + this.beltSpeed * dt;
        const out = here.out + (access.loadOut - here.out) * Math.min(1, dt * 3);
        const p = line.at(along, out);
        player.x = p.x;
        player.z = p.z;
        player.y = this.ground.surfaceHeight(p.x, p.z) + CARPET_HEIGHT;
        const turn = ((line.heading - player.heading + 540) % 360) - 180;
        player.heading += Math.sign(turn) * Math.min(Math.abs(turn), 120 * dt);
        player.speed = 0;
        this.setHint('STAND STILL: THE CHAIR WILL PICK YOU UP');

        if (along >= access.loadAlong - 0.02 || seconds <= 0.02) {
            const chair = this.carpetChair;
            this.carpet = null;
            this.carpetChair = -1;
            player.onCarpet = false;
            this.board(line, chair);
        }
    }

    // ---------- THE QUEUE AND THE GATES (chairlifts) ----------
    // Ski into the funnel and you take your place at the back of the
    // queue (liftQueues.ts): it moves you up a row each time the front
    // row goes. At the front, your gate reads your pass (a beep, the
    // door swings open) and you shuffle through onto the carpet. With
    // nobody waiting you ski straight up to a gate. S leaves the queue,
    // W hurries the wait.

    setQueues(queues: QueueLink) { this.queues = queues; }

    // The front row of the queue is going through: open the doors
    openGates(line: LiftLine) {
        const access = this.accesses.find(a => a.line === line);
        if (access) for (const door of access.doors) door.hold = Math.max(door.hold, 1.6);
    }

    // Your row is at the front: through your gate
    yourTurn(line: LiftLine) {
        // (a lift without gates: on you get, from the front of the queue)
        if (this.queuedLine === line && player.queued) {
            this.queuedLine = null;
            player.queued = false;
            this.setHint('');
            this.board(line);
            return;
        }
        const access = this.accesses.find(a => a.line === line);
        if (!access || !player.queued || this.queuedAt !== access) return;
        this.startWalkIn(access);
    }

    private startWalkIn(access: Access) {
        const here = this.toStation(access.line, player.x, player.z);
        let lane = 0;
        access.lanes.forEach((along, k) => { if (Math.abs(along - here.along) < Math.abs(access.lanes[lane] - here.along)) lane = k; });
        this.walkIn = { access, lane, through: false };
        this.queuedAt = null;
        player.queued = true;
        player.speed = 0;
        playGateBeep();
    }

    // Where you are in a chairlift's funnel: (along, how far in front of
    // the gates), or null if not inside it
    private inFunnel(access: Access, x: number, z: number): { along: number; front: number } | null {
        const here = this.toStation(access.line, x, z);
        const front = here.out - access.gateOut;
        if (front < 0.2 || front > 26) return null;
        const spread = Math.tan(38 * Math.PI / 180) * front;
        if (here.along < access.carpetStart - 0.4 - spread || here.along > access.carpetEnd + spread) return null;
        return { along: here.along, front };
    }

    // In a queue, through a gate, or joining one: true while it moves you
    private updateQueue(dt: number, input: PlayerInput, braked: boolean): boolean {
        if (this.walkIn) {
            if (!player.queued) { this.walkIn = null; return false; }   // (restart, map)
            this.updateWalkIn(dt);
            return true;
        }
        // (moved out of the queue some other way: a restart, the map)
        if (!player.queued && (this.queuedAt || this.queuedLine)) {
            this.queues?.leave();
            this.queuedAt = null;
            this.queuedLine = null;
        }
        if (player.queued) {
            const spot = this.queues?.spot();
            const access = this.queuedAt;
            const queuedFor = access?.line ?? this.queuedLine;
            // (the queue's gone: the lift closed, you were moved off)
            if (!spot || !queuedFor) {
                player.queued = false;
                this.queuedAt = null;
                this.queuedLine = null;
                return false;
            }
            if (braked) {
                this.queues!.leave();
                player.queued = false;
                this.queuedAt = null;
                if (access) this.keepOut = access;
                else this.keepOutLine = this.queuedLine;
                this.queuedLine = null;
                this.setHint('');
                return false;
            }
            this.queues!.hurry = input.accelerate;
            // shuffle up to your place, facing the gates
            const dx = spot.x - player.x, dz = spot.z - player.z, d = Math.hypot(dx, dz);
            const step = Math.min(d, 2.2 * dt);
            if (d > 0.001) { player.x += dx / d * step; player.z += dz / d * step; }
            player.y = this.ground.surfaceHeight(player.x, player.z);
            const turn = ((spot.heading - player.heading + 540) % 360) - 180;
            player.heading += Math.sign(turn) * Math.min(Math.abs(turn), 150 * dt);
            player.speed = 0;
            const name = queuedFor.name;
            this.setHint(spot.ahead > 0
                ? `IN THE QUEUE FOR THE ${name} · ${spot.ahead} ROW${spot.ahead > 1 ? 'S' : ''} AHEAD · HOLD W TO HURRY · S TO LEAVE THE QUEUE`
                : `IN THE QUEUE FOR THE ${name} · YOU'RE NEXT · S TO LEAVE THE QUEUE`);
            return true;
        }
        // joining: skiing into a funnel, slowly, on skis
        if (player.airborne || player.riding || player.onCarpet || player.towed >= 0 || player.onFoot || player.crashTimer > 0) return false;
        for (const access of this.accesses) {
            const line = access.line;
            if (Math.abs(player.x - line.bx) > 45 || Math.abs(player.z - line.bz) > 45) continue;
            const at = this.inFunnel(access, player.x, player.z);
            if (!at) { if (this.keepOut === access) this.keepOut = null; continue; }
            if (this.keepOut === access) continue;
            const rows = this.queues?.rows(line) ?? 0;
            const reach = rows > 0 ? 1.3 + rows * 1.7 + 4 : 1.6;
            if (at.front > reach || player.speed > 9) continue;
            // (closed, or the Italian pass not bought: the hint says how, offerRide)
            if (!this.openNow(line) || this.needsPass(line)) return false;
            if (rows > 0 && this.queues!.join(line)) {
                this.queuedAt = access;
                player.queued = true;
                player.speed = 0;
                return true;
            }
            // nobody waiting: straight up to a gate
            if (rows === 0 && at.front <= 1.6 && at.along > access.lanes[0] - GATE_LANE && at.along < access.lanes[access.lanes.length - 1] + GATE_LANE) {
                this.startWalkIn(access);
                return true;
            }
        }
        return false;
    }

    // Through the gate (its door held open) and onto the carpet
    private updateWalkIn(dt: number) {
        const walk = this.walkIn!;
        const { access, lane } = walk;
        const line = access.line;
        const door = access.doors[lane];
        const along = access.lanes[lane];
        const here = this.toStation(line, player.x, player.z);
        // first lined up in front of the gate, then through it
        if (!walk.through && Math.abs(here.along - along) < 0.08 && here.out < access.gateOut + 0.75) walk.through = true;
        const target = walk.through ? line.at(along, access.loadOut) : line.at(along, access.gateOut + 0.7);
        const dx = target.x - player.x, dz = target.z - player.z, d = Math.hypot(dx, dz);
        const step = Math.min(d, WALK_IN_SPEED * dt);
        if (d > 0.001) { player.x += dx / d * step; player.z += dz / d * step; }
        player.y = this.ground.surfaceHeight(player.x, player.z) + (here.out < access.loadOut + CARPET_WIDTH / 2 ? CARPET_HEIGHT : 0);
        player.speed = 0;
        if (here.out > access.gateOut - 0.8) door.hold = Math.max(door.hold, 0.5);
        // facing the gate, then turning up the lift as you step onto the carpet
        const into = Math.atan2(-line.rightX, -line.rightZ) * 180 / Math.PI;
        const want = walk.through && here.out < access.gateOut - 0.3 ? line.heading : into;
        const turn = ((want - player.heading + 540) % 360) - 180;
        player.heading += Math.sign(turn) * Math.min(Math.abs(turn), 200 * dt);
        this.setHint(`${line.name} · THROUGH THE GATE ONTO THE CARPET`);
        if (walk.through && d < 0.05) {
            // on the carpet: it takes you to your chair
            this.walkIn = null;
            player.queued = false;
            player.heading = line.heading;
            player.onCarpet = true;
            player.carvingLean = 0;
            this.carpet = access;
            this.carpetChair = -1;
        }
    }

    // The doors swing open while held, and shut again; only near you
    private updateDoors(dt: number) {
        for (const access of this.accesses) {
            const line = access.line;
            const near = Math.abs(player.x - line.bx) < 200 && Math.abs(player.z - line.bz) < 200;
            for (const door of access.doors) {
                if (door.entity.enabled !== near) door.entity.enabled = near;
                door.hold = Math.max(0, door.hold - dt);
                const target = door.hold > 0 ? 1 : 0;
                if (!near) { door.open = target; continue; }
                if (door.open === target) continue;
                door.open = target > door.open ? Math.min(1, door.open + dt * 2.5) : Math.max(0, door.open - dt * 1.6);
                const e = door.open * door.open * (3 - 2 * door.open);
                const turn = ((door.openYaw - door.shutYaw + 540) % 360) - 180;
                door.entity.setEulerAngles(0, door.shutYaw + turn * e, 0);
            }
        }
    }

    // For the piste map and tests
    get all(): readonly LiftLine[] { return this.lines; }

    // Where a queue forms at a lift's bottom (liftQueues.ts): the front of
    // it, the way it grows back from there, and how many abreast
    queueAt(line: LiftLine): { x: number; z: number; backX: number; backZ: number; abreast: number; open: boolean } {
        const open = isOpen(this.hoursOf(line));
        if (line.kind === 'chair') {
            // in the net funnel, facing the gates beside the carpet (you
            // come in from the side), growing out towards the piste
            const access = this.accesses.find(a => a.line === line);
            if (access) {
                const p = line.at((access.carpetStart + access.carpetEnd - 0.4) / 2, access.gateOut + 1.3);
                return { x: p.x, z: p.z, backX: line.rightX, backZ: line.rightZ, abreast: 3, open };
            }
            const p = line.at(-1.2, 3);
            return { x: p.x, z: p.z, backX: -line.dirX, backZ: -line.dirZ, abreast: 3, open };
        }
        if (line.spec.enclosed) {
            // out from the station's door
            const p = this.atDoor(line, false, 3.2), { side } = line.doors![0];
            return { x: p.x, z: p.z, backX: side * line.rightX, backZ: side * line.rightZ, abreast: 2, open };
        }
        // a drag lift: back down the track from where the bar picks you up
        const p = line.at(line.loadAt - 3, line.gauge / 2);
        return { x: p.x, z: p.z, backX: -line.dirX, backZ: -line.dirZ, abreast: 1, open };
    }

    // ---------- FOR THE PEOPLE GETTING ON AND OFF (liftQueues.ts) ----------

    // Seat `seat` of a chair `s` metres round the loop: where somebody in
    // `outfit` sits there
    seatSpot(line: LiftLine, s: number, seat: number, outfit: number): { x: number; y: number; z: number; heading: number } {
        line.ropePoint(s, this.point);
        const at = line.seatList[seat];
        const p = this.chairMatrix(this.point).transformPoint(this.position.set(at.x, seatedY(at, outfit), at.z), this.position);
        return { x: p.x, y: p.y, z: p.z, heading: this.point.heading };
    }

    // The way from place `column` in the front row to where chair seat
    // `seat` scoops you up: through the gate, onto the carpet
    wayToSeat(line: LiftLine, column: number, seat: number): [number, number][] {
        const out: [number, number][] = [];
        const to = (along: number, side: number) => { const p = line.at(along, side); out.push([p.x, p.z]); };
        const access = this.accesses.find(a => a.line === line);
        const side = line.gauge / 2 - line.seatList[seat].x;        // (local -x is the outside)
        if (access) {
            const lane = access.lanes[Math.min(column, access.lanes.length - 1)];
            to(lane, access.gateOut + 0.7);
            to(lane, access.gateOut - 0.5);
            to(Math.min(lane + 0.6, line.loadAt - 0.3), side);
        }
        to(line.loadAt + 0.35, side);
        return out;
    }

    // Into the station building (or out of it): the doorway's middle, from
    // inside to outside; and a spot behind the wall beside it, out of sight
    doorway(line: LiftLine, top: boolean): { behind: [number, number]; inside: [number, number]; outside: [number, number] } {
        const { along, side, wall } = line.doors![top ? 1 : 0];
        const i = line.at(along, side * (wall - 0.9)), o = this.atDoor(line, top, 0.6), b = line.at(along + (top ? 3.6 : -3.6), side * (wall - 0.9));
        return { behind: [b.x, b.z], inside: [i.x, i.z], outside: [o.x, o.z] };
    }

    // Where people ski off from at the top, clear of the station
    topClear(line: LiftLine): { x: number; z: number } {
        if (line.spec.enclosed) return this.atDoor(line, true, 5);
        if (line.kind === 'chair') return line.at(line.length - 1, line.gauge / 2 + 6.5);
        return line.at(line.length - 5, line.gauge / 2 + 3);
    }

    // Is a spot in a station, in some netting or on a drag lift's track?
    // (nobody skis through those)
    inTheWay(x: number, z: number): boolean {
        for (const line of this.lines) {
            const dx = x - line.bx, dz = z - line.bz;
            const along = dx * line.dirX + dz * line.dirZ, out = dx * line.rightX + dz * line.rightZ;
            const half = line.gauge / 2, L = line.length;
            if (along < -14 || along > L + 14 || Math.abs(out) > 28) continue;
            const end = Math.min(along, L - along);             // (negative: behind the wheel)
            if (line.spec.enclosed) {
                const { back, front, width } = stationSize(line), door = line.doors![along < L / 2 ? 0 : 1];
                if (end > -back - 1 && end < front + 1 && Math.abs(out) < width / 2 + 1) return true;
                if (Math.abs(along - door.along) < 2.6 && out * door.side > 0 && out * door.side < door.wall + door.steps) return true;
            } else if (line.kind === 'chair') {
                if (end > -5 && end < STATION_LENGTH + 3 && Math.abs(out) < half + 3) return true;
            } else if (end > -2 && Math.abs(out) < half + 1.4) return true;
        }
        for (const net of this.nets) {
            const nx = net.bx - net.ax, nz = net.bz - net.az;
            const t = Math.max(0, Math.min(1, ((x - net.ax) * nx + (z - net.az) * nz) / (nx * nx + nz * nz)));
            if (Math.hypot(x - net.ax - nx * t, z - net.az - nz * t) < 1.8) return true;
        }
        return false;
    }

    // The chair or bar that's yours (-1: none), and whether you're on your
    // way to it
    yours(line: LiftLine): number {
        return this.ride === line ? this.mover : this.carpet?.line === line ? this.carpetChair : -1;
    }

    youLoading(line: LiftLine): boolean {
        return this.walkIn?.access.line === line || this.carpet?.line === line || (this.ride === line && this.waiting);
    }

    // A bar with somebody on it: its own copy, stretched down to them
    makeTow(line: LiftLine): pc.Entity {
        const tow = new pc.Entity('Tow bar');
        for (const mesh of [this.riderHanger.render!.meshInstances[0].mesh, this.riderPole.render!.meshInstances[0].mesh, this.barMesh(line.kind)]) {
            const part = new pc.Entity('part');
            part.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh!, liftMaterial)], castShadows: false });
            tow.addChild(part);
        }
        app.root.addChild(tow);
        return tow;
    }

    placeTow(line: LiftLine, tow: pc.Entity, s: number, snow: number) {
        const spot = line.at(s, line.gauge / 2), cableY = line.ropeY(s);
        const length = Math.max(0.3, cableY - 0.6 - snow - 0.72);
        tow.setPosition(spot.x, cableY, spot.z);
        tow.setEulerAngles(0, line.heading, 0);
        const [, pole, bar] = tow.children;
        pole.setLocalPosition(0, -0.6, 0);
        pole.setLocalScale(1, length, 1);
        bar.setLocalPosition(0, -0.6 - length, -0.22);
    }

    // Where to stand to get on a lift
    loadingSpot(line: LiftLine): { x: number; z: number } {
        if (line.kind === 'tram') {
            this.tramMatrix(line, 0);
            const p = this.matrix.transformPoint(TRAM_RIDER, this.position);
            return { x: p.x, z: p.z };
        }
        if (line.spec.seated) {
            line.ropePoint(line.loadAt, this.point);
            this.chairMatrix(this.point);
            const p = this.matrix.transformPoint(riderPosition(line), this.position);
            return { x: p.x, z: p.z };
        }
        return line.at(line.loadAt, line.gauge / 2);
    }

    private chairMatrix(point: RopePoint): pc.Mat4 {
        this.position.set(point.x, point.y, point.z);
        this.rotation.setFromEulerAngles(0, point.heading, 0);
        return this.matrix.setTRS(this.position, this.rotation, pc.Vec3.ONE);
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, input: PlayerInput, camera: pc.Vec3) {
        this.frameDt = dt;
        this.updateSkip(dt);

        // Something else moved you (restart, the piste map): off the lift
        if (this.ride && !player.riding && player.towed < 0) this.stopRiding();

        for (const line of this.lines) {
            // (holding W also hurries the wait for a cable car cabin)
            const fast = line === this.ride && input.accelerate && (!this.waiting || line.kind === 'tram');
            // (...and the chairs come faster while you hurry the queue)
            const hurried = player.queued && !!this.queues?.hurry && line === (this.queuedAt?.line ?? this.queuedLine);
            // (a cable car's `travel` is a clock in seconds, the others' metres of rope)
            line.travel += (line.kind === 'tram' ? 1 : line.speed) * (fast ? FAST_FORWARD : hurried ? QUEUE_HURRY : 1) * dt;
        }
        this.show(camera);

        // the carpets' rubber belts keep rolling (the texture moves)
        this.beltOffset = (this.beltOffset - this.beltSpeed * dt / 0.5) % 1;
        this.carpetMaterial.diffuseMapOffset = this.beltScroll.set(0, this.beltOffset);
        this.carpetMaterial.update();

        const pressed = input.board && !this.boardWasPressed;
        this.boardWasPressed = input.board;
        const braked = input.brake && !this.queueBrakeWas;
        this.queueBrakeWas = input.brake;
        this.updateDoors(dt);

        if (!this.ride) {
            if (this.carpet) {
                if (player.onCarpet) { this.updateCarpet(dt); return; }
                this.carpet = null;           // (moved off it: restart, map)
                this.beltSpeed = CARPET_SPEED;
            }
            if (this.updateQueue(dt, input, braked)) return;
            if (!player.airborne && !player.riding && player.towed < 0 && !player.onCarpet && !player.onFoot) {
                this.slideAlongNets();
                if (this.enterCarpet(pressed)) return;
            }
            this.offerRide(pressed);
            return;
        }
        if (this.ride.kind === 'tram') this.rideTram(input, pressed);
        else if (this.ride.spec.seated) this.rideChair(input, pressed);
        else this.rideBar(input, pressed);
    }

    // Draws the chairs, cabins and people near the camera, where they are now
    // (in the menus too, where the lifts stand still: all 50 lifts' people
    // at once are far too much to draw)
    show(camera: pc.Vec3) {
        for (const line of this.lines) {
            const near = Math.hypot(line.midX - camera.x, line.midZ - camera.z) < VISIBLE_DISTANCE + line.length / 2 + 200;
            line.movers.enabled = near;
            if (!near) continue;
            if (line.kind === 'tram') this.placeTram(line);
            else this.placeMovers(line, camera);
        }
    }

    // ---------- PEOPLE RIDING ----------
    // Chairs and gondola cabins carry people: going up in the day, more
    // in the morning rush, fewer late on, nobody once the lifts close (a
    // few ride a gondola back down). Which chair is full changes each
    // time round the loop.

    private buildRiders(line: LiftLine, device: pc.GraphicsDevice, meshes: Map<string, pc.Mesh>) {
        const cabin = line.kind === 'gondola';
        // where people sit: along the chair's seats, or on the cabin's two
        // benches facing each other
        const seats: Seat[] = [];
        if (cabin) {
            for (const x of [-0.55, 0, 0.55]) {
                seats.push({ x: CABIN_CENTRE + x, y: -2.725, z: -0.8, heading: 0 });
                seats.push({ x: CABIN_CENTRE - x, y: -2.725, z: 0.8, heading: 180 });
            }
        } else {
            const half = (line.seats * 0.5 + 0.2) / 2;
            for (let i = 0; i < line.seats; i++) seats.push({ x: CHAIR_CENTRE - half + 0.35 + i * 0.5, y: -2.35, z: -0.04, heading: 0 });
        }
        line.seatList = seats;
        // three loads: one person, about half full, full
        const loads = cabin
            ? [[0, 3], [0, 1, 2, 5], seats.map((_, i) => i)]
            : [[Math.floor(line.seats / 2)], seats.map((_, i) => i).filter(i => i % 2 === 0), seats.map((_, i) => i)];
        loads.forEach((load, v) => {
            // (different clothes for each; some are kids)
            let n = (v * 31 + line.seats) * 7 + 3;
            const random = () => { n = (n * 16807) % 2147483647; return (n - 1) / 2147483646; };
            random();
            const people = load.map(seat => {
                const kid = random() < 0.15;
                return { seat, outfit: kid ? ADULT_OUTFITS + Math.floor(random() * (OUTFITS.length - ADULT_OUTFITS)) : Math.floor(random() * ADULT_OUTFITS) };
            });
            line.loadPeople.push(people);
            const key = `${line.kind}${line.seats}/${v}`;
            let mesh = meshes.get(key);
            if (!mesh) {
                mesh = buildSeated(people.map(p => seats[p.seat]), people.map(p => p.outfit), cabin).toMesh(device);
                meshes.set(key, mesh);
            }
            const matrices = new Float32Array(line.count * 16);
            const buffer = new pc.VertexBuffer(device, pc.VertexFormat.getDefaultInstancingFormat(device), line.count,
                { usage: pc.BUFFER_DYNAMIC, data: matrices });
            const instance = new pc.MeshInstance(mesh, peopleMaterial);
            instance.setInstancing(buffer, true);
            instance.instancingCount = 0;
            instance.cull = false;
            line.riders.push({ matrices, buffer, instance, shown: 0 });
        });
        const entity = new pc.Entity(`${line.name} riders`);
        entity.addComponent('render', { meshInstances: line.riders.map(r => r.instance), castShadows: true });
        line.movers.addChild(entity);
    }

    // Which round a chair is on (counted twice: once going up, once down)
    private roundOf(line: LiftLine, i: number, s: number): number {
        const lap = Math.floor((i * line.spacing + line.travel) / line.loop);
        return lap * 2 + (s > line.length + Math.PI * line.gauge / 4 ? 1 : 0);
    }

    // Who's on chair (or bar) `i`, at `s` metres round the loop: a load
    // (0..2) or -1. Decided once, as it leaves the bottom, and kept until
    // the top: nobody comes or goes on the way. Where you can see people
    // getting on it's up to them (liftQueues.ts: setLoad).
    loadOf(line: LiftLine, i: number, s = line.moverAt(i)): number {
        const L = line.length, arc = Math.PI * line.gauge / 2;
        const up = s > line.loadAt && s < L + arc / 2;
        const down = line.kind === 'gondola' && s > L + arc + line.loadAt && s < 2 * L + arc - line.spec.unload;
        if (!up && !down) return -1;
        const round = this.roundOf(line, i, s);
        if (line.rounds[i] !== round) {
            line.rounds[i] = round;
            line.loads[i] = up && line.held && s < line.loadAt + 4 ? -1 : this.guessLoad(line, i, round, s, down);
        }
        return line.loads[i];
    }

    setLoad(line: LiftLine, i: number, load: number) {
        line.rounds[i] = this.roundOf(line, i, line.moverAt(i));
        line.loads[i] = load;
    }

    // (the clock was set, or the menu's crowd changed: everyone anew)
    forgetLoads() {
        for (const line of this.lines) line.rounds.fill(-1);
    }

    private guessLoad(line: LiftLine, i: number, round: number, s: number, down: boolean): number {
        // how busy it was when this chair left, and whether the lift was open
        const gone = down ? s - line.length - Math.PI * line.gauge / 2 : s;
        const left = clockMinutes() - gone / line.speed / 60 * (TIME_SPEEDS[settings.timeSpeed] ?? TIME_SPEEDS.normal);
        if (settings.npcs <= 0 || !isOpen(this.hoursOf(line), left)) return -1;
        const share = Math.max(slopeCrowd(left).crowd, slopeCrowd().crowd) * Math.min(1, 0.45 + settings.npcs * 0.12);
        let h = (i * 374761393 + round * 668265263 + line.count * 2246822519) | 0;
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        const a = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
        const b = ((Math.imul(h, 2654435761) >>> 0) % 1000) / 1000;
        if (a >= share * (down ? 0.2 : 0.9)) return -1;
        // (a full morning rush fills the chairs)
        const full = 0.15 + share * 0.25;
        return b < full ? 2 : b < full + 0.4 ? 1 : 0;
    }

    // Only the chairs near the camera go in the list to draw (packed at
    // the front; the rest of the list is not drawn at all)
    private placeMovers(line: LiftLine, camera: pc.Vec3) {
        let shown = 0;
        for (const r of line.riders) r.shown = 0;
        const far2 = VISIBLE_DISTANCE * VISIBLE_DISTANCE;
        for (let i = 0; i < line.count; i++) {
            if (line === this.ride && i === this.mover && !line.spec.seated && !this.waiting) continue;  // (drawn by riderHanger)
            if (line === this.ride && i === this.mover && line.kind === 'chair') continue;              // (drawn by riderChair)
            if (line.towing.has(i)) continue;                                                            // (drawn with who's holding it)
            line.ropePoint(line.moverAt(i), this.point);
            const dx = this.point.x - camera.x, dz = this.point.z - camera.z;
            if (dx * dx + dz * dz > far2) continue;
            const matrix = this.chairMatrix(this.point).data;
            line.matrices.set(matrix, shown * 16);
            shown++;
            const load = line.riders.length && dx * dx + dz * dz < RIDERS_DISTANCE * RIDERS_DISTANCE ? this.loadOf(line, i) : -1;
            if (load >= 0) {
                const r = line.riders[load];
                r.matrices.set(matrix, r.shown * 16);
                r.shown++;
            }
        }
        for (const instance of line.movers.render!.meshInstances) instance.instancingCount = shown;
        if (shown > 0) line.buffer.setData(line.matrices);
        for (const r of line.riders) {
            r.instance.instancingCount = r.shown;
            if (r.shown > 0) r.buffer.setData(r.matrices);
        }
    }

    private setHint(text: string) {
        if (text !== this.hint) { this.hint = text; showHint(text); }
    }

    // Near the bottom of a lift? Show the way on, or offer a ride (E).
    private offerRide(pressed: boolean) {
        if (this.keepOutLine) {
            const q = this.queueAt(this.keepOutLine);
            if (Math.hypot(player.x - q.x, player.z - q.z) > 12) this.keepOutLine = null;
        }
        if (player.riding || player.onCarpet || player.queued || player.towed >= 0 || player.airborne) return;
        let best: LiftLine | null = null, bestD = BOARDING_DISTANCE;
        for (const line of this.lines) {
            // (a chairlift with gates: only through them, in the queue)
            if (this.accesses.some(a => a.line === line)) continue;
            const spot = this.boardingSpot(line);
            let d = Math.hypot(player.x - spot.x, player.z - spot.z);
            // (people waiting: from the back of their queue too)
            const rows = d < 50 ? this.queues?.rows(line) ?? 0 : 0;
            if (rows > 0) {
                const q = this.queueAt(line), back = rows * 1.7 + 2;
                d = Math.min(d, Math.hypot(player.x - q.x - q.backX * back, player.z - q.z - q.backZ * back));
            }
            if (d < bestD) { bestD = d; best = line; }
        }
        // in front of a chairlift's gates: the way on
        let gates: Access | null = null;
        for (const access of this.accesses) {
            const line = access.line;
            if (Math.abs(player.x - line.bx) > 50 || Math.abs(player.z - line.bz) > 50) continue;
            const gate = line.at((access.carpetStart + access.carpetEnd) / 2, access.gateOut);
            const here = this.toStation(line, player.x, player.z);
            if (Math.hypot(player.x - gate.x, player.z - gate.z) < 45 && here.out > access.gateOut) gates = access;
        }
        const canBoard = player.crashTimer <= 0 && player.speed < 8;
        // into a gondola or cable car station's doorway: in you go
        for (const line of this.lines) {
            if (!line.spec.enclosed || player.crashTimer > 0) continue;
            const here = this.toStation(line, player.x, player.z);
            const { along, side, wall, steps } = line.doors![0], out = here.out * side - wall;
            if (Math.abs(here.along - along) < DOOR_HALF + 0.3 && out > -1.5 && out < steps + 1.2) {
                if (this.keepOutLine === line) {
                    // (you've just left its queue: not up the steps)
                    if (out < steps) { const p = line.at(here.along, side * (wall + steps)); player.x = p.x; player.z = p.z; player.speed = 0; }
                    return;
                }
                if (this.passOk(line, pressed)) this.boardOrQueue(line);
                return;
            }
        }
        // On foot you can walk into a gondola or cable car, but a chair or
        // drag lift needs skis
        if (player.onFoot && best && !best.spec.enclosed) {
            this.setHint(`PUT YOUR SKIS ON (F) TO TAKE THE ${best.name}`);
            return;
        }
        if (player.onFoot && gates && !best) {
            this.setHint(`PUT YOUR SKIS ON (F) TO TAKE THE ${gates.line.name}`);
            return;
        }
        // skiing backwards (switch, after a 180) you can't get on a chair
        // or drag lift: turn around first
        const switchStance = Math.abs((((player.landedRotation % 360) + 360) % 360) - 180) < 60;
        if (best && canBoard && !best.spec.enclosed && switchStance) {
            if (pressed && player.speed < 1) {
                // a few steps round: now facing forwards on your skis
                player.heading = (player.heading + player.landedRotation) % 360;
                player.landedRotation = 0;
                this.setHint(`PRESS E TO TAKE THE ${best.name}`);
            } else {
                this.setHint(`YOU'RE SKIING BACKWARDS · STOP AND PRESS E TO TURN AROUND`);
            }
            return;
        }
        // an Italian lift without the international pass: buy it first
        if (best && canBoard && this.needsPass(best)) {
            if (this.passOk(best, pressed) && pressed) this.boardOrQueue(best);
            return;
        }
        // closed (before the morning opening, after the last ride)
        if (best && !this.openNow(best)) {
            this.setHint(closedHint(best.name, this.hoursOf(best)));
            return;
        }
        if (gates && (!best || best === gates.line)) {
            // (passOk: closed, or E buys the Italian pass; its own hint)
            if (this.passOk(gates.line, pressed)) this.setHint(`${gates.line.name}: SKI INTO THE QUEUE · THE GATE OPENS WHEN IT'S YOUR TURN`);
        } else if (best) {
            const rows = this.queues?.rows(best) ?? 0;
            this.setHint(!canBoard ? `SLOW DOWN TO TAKE THE ${best.name}`
                : rows > 0 ? `PRESS E TO JOIN THE QUEUE FOR THE ${best.name} · ${rows} ROW${rows > 1 ? 'S' : ''} WAITING`
                : `PRESS E TO TAKE THE ${best.name}`);
        } else if (this.hint) {
            this.setHint('');
        }
        if (best && canBoard && pressed) this.boardOrQueue(best);
    }

    // Onto a lift without gates, or (people waiting) into its queue at
    // the back: you shuffle up with them and get on from the front
    private boardOrQueue(line: LiftLine) {
        const rows = this.queues?.rows(line) ?? 0;
        if (rows > 0 && this.queues!.join(line)) {
            this.queuedLine = line;
            player.queued = true;
            player.speed = 0;
            return;
        }
        this.board(line);
    }

    // Facing up the lift? (the way you face: after a 180 you ski backwards)
    private facing(line: LiftLine): boolean {
        const facing = (player.heading + player.landedRotation) * Math.PI / 180;
        return Math.sin(facing) * line.dirX + Math.cos(facing) * line.dirZ > 0.35;
    }

    // ---------- THE LIFT PASS ----------
    // Zermatt's lifts are on your pass; the ones in Italy (Breuil-Cervinia,
    // Valtournenche: where you get on, south of the border) need the
    // international extension (see liftPass.ts)

    private needsPass(line: LiftLine): boolean {
        return this.isItalian(line) && !hasInternational();
    }

    private isItalian(line: LiftLine): boolean {
        let italian = this.italian.get(line);
        if (italian === undefined) {
            italian = inItaly(line.bx, line.bz);
            this.italian.set(line, italian);
        }
        return italian;
    }

    // ---------- OPENING HOURS (liftHours.ts) ----------

    private hoursOf(line: LiftLine): Hours {
        let hours = this.hours.get(line);
        if (!hours) {
            const top = this.ground.surfaceHeight(line.bx + line.dirX * line.length, line.bz + line.dirZ * line.length);
            hours = liftHours(line.name, this.isItalian(line), top);
            this.hours.set(line, hours);
        }
        return hours;
    }

    // The stations, for their sound (worldSounds.ts): where, what kind,
    // seconds between chairs passing through, and whether it runs now
    private spots: { x: number; y: number; z: number; kind: Kind; interval: number; line: LiftLine }[] | null = null;
    stationSounds() {
        if (!this.spots) {
            this.spots = [];
            for (const line of this.lines) {
                const interval = line.kind === 'tram' ? 0 : line.spacing / line.speed;
                for (const a of [0, line.length]) {
                    const x = line.bx + line.dirX * a, z = line.bz + line.dirZ * a;
                    this.spots.push({ x, y: this.ground.surfaceHeight(x, z), z, kind: line.kind, interval, line });
                }
            }
        }
        return this.spots.map(s => ({ x: s.x, y: s.y, z: s.z, kind: s.kind, interval: s.interval, open: this.openNow(s.line) }));
    }

    openNow(line: LiftLine): boolean {
        return isOpen(this.hoursOf(line));
    }

    // Can you ride it? If not, how to (E buys the day's pass)
    private passOk(line: LiftLine, pressed: boolean): boolean {
        // (and open: not before the morning or after the last ride)
        if (!this.openNow(line)) {
            this.setHint(closedHint(line.name, this.hoursOf(line)));
            return false;
        }
        if (!this.needsPass(line)) return true;
        if (pressed) {
            const problem = buyInternational();
            if (!problem) {
                showTrick(`INTERNATIONAL PASS · ${formatChf(INTERNATIONAL_PRICE)} · VALID ALL DAY`, 3);
                this.setHint('');
                return true;
            }
            showTrick(problem, 3);
        }
        this.setHint(`${line.name} · AN ITALIAN LIFT: YOUR ZERMATT PASS DOESN'T COVER IT · PRESS E TO BUY THE INTERNATIONAL DAY PASS (${formatChf(INTERNATIONAL_PRICE)})`);
        return false;
    }

    private board(line: LiftLine, chair = -1) {
        this.ride = line;
        setRideControls(line.kind === 'chair' ? (line.bubble ? 'bubble' : 'chair') : line.spec.seated ? 'cabin' : 'tow', line.name);
        this.waiting = true;
        // (a cable car: wait between the two cabins' places until one is in; others: at the loading spot)
        const spot = line.kind === 'tram' ? line.at(line.loadAt - 0.5, 0.9) : this.loadingSpot(line);
        player.x = spot.x;
        player.z = spot.z;
        player.y = line.spec.enclosed
            ? line.ropeY(line.loadAt) - line.spec.stationHeight      // on the station floor
            : this.ground.surfaceHeight(spot.x, spot.z);
        player.heading = line.heading;
        player.speed = 0;
        player.carvingLean = 0;
        player.airRotation = 0;
        player.landedRotation = 0;
        player.airborne = false;
        if (line.spec.seated) player.riding = true;
        else player.towed = 1;
        // skis off and in the cabin's rack
        if (line.spec.enclosed) {
            stowSkis(true);
            this.inHall(line, line.loadAt, line.kind === 'tram' ? 0 : line.gauge / 2);
            snapCamera();           // (in through the door, not through the wall)
        }

        if (line.kind === 'tram') {
            // the cabin that leaves the bottom next
            this.mover = line.tramUntil(0, line.travel, false) <= line.tramUntil(1, line.travel, false) ? 0 : 1;
            player.chairWait = 9;
            return;
        }

        // the next chair/bar to come round to the loading spot
        let best = 0, bestGap = Infinity;
        for (let i = 0; i < line.count; i++) {
            const gap = ((line.loadAt - line.moverAt(i)) % line.loop + line.loop) % line.loop;
            // (one that is only just past still scoops you up)
            const g = gap > line.loop - 1.5 ? gap - line.loop : gap;
            if (g < bestGap) { bestGap = g; best = i; }
        }
        this.mover = chair >= 0 && this.chairGap(line, chair) > -1.5 ? chair : best;
        if (line.kind === 'chair') this.setRiderChair(line);
        if (!line.spec.seated && this.riderBarKind !== line.kind) this.setRiderBar(line.kind);
    }

    // Metres the rider's chair/bar still has to go to reach the loading spot
    private toLoading(): number {
        const line = this.ride!;
        const gap = ((line.loadAt - line.moverAt(this.mover)) % line.loop + line.loop) % line.loop;
        return gap > line.loop - 1.5 ? gap - line.loop : gap;
    }

    // Your chair: its own copy, so the bar and the bubble can move
    private setRiderChair(line: LiftLine) {
        if (this.riderChairSeats !== line.seats) {
            this.riderChairSeats = line.seats;
            const parts = this.chairParts(line.seats);
            const render = (entity: pc.Entity, mesh: pc.Mesh, material: pc.Material) => {
                // (the meshes are kept for next time: removing the render
                // must not destroy them)
                mesh.incRefCount();
                if (entity.render) entity.removeComponent('render');
                const instance = new pc.MeshInstance(mesh, material);
                entity.addComponent('render', { meshInstances: [instance], castShadows: true });
            };
            render(this.riderChair, parts.chair, liftMaterial);
            render(this.riderChairBar, parts.bar, liftMaterial);
            render(this.riderChairBubble, parts.bubble, getBubbleMaterial());
            render(this.riderChairRim, parts.rim, liftMaterial);
        }
        this.riderChairBubble.enabled = line.bubble;
        this.barAngle = BAR_UP;
        this.bubbleAngle = BUBBLE_OPEN;
        this.bubbleClosed = false;
        this.riderChair.enabled = true;
    }

    // The camera keeps inside a station's hall while you're in it. `along`:
    // where you are, `side`: which side of the line
    private inHall(line: LiftLine, along: number, side: number) {
        if (!line.spec.enclosed) { player.hall = 0; return; }
        const { front } = stationSize(line), end = Math.min(along, line.length - along);
        // (it's a few metres behind you: out later at the bottom, in sooner at the top)
        const out = along < line.length / 2 ? (end - front - 5.5) / 9 : (end - front - 1) / 11;
        const t = Math.max(0, Math.min(1, out));
        player.hall = 1 - t * t * (3 - 2 * t);
        player.hallAside = -Math.sign(side) * 3.3;
    }

    // Move your chair along, lower or lift the bar (by itself: down once
    // out of the station, up again before the top) and the bubble (S)
    private updateRiderChair(line: LiftLine, input: PlayerInput) {
        const dt = this.frameDt;
        const s = line.moverAt(this.mover);
        line.ropePoint(s, this.point);
        this.riderChair.setPosition(this.point.x, this.point.y, this.point.z);
        this.riderChair.setEulerAngles(0, this.point.heading, 0);

        const riding = !this.waiting && s > line.loadAt + 4 && s < line.length - line.spec.unload - 14;
        this.barAngle = approachAngle(this.barAngle, riding ? 0 : BAR_UP, 55 * dt);
        this.riderChairBar.setLocalEulerAngles(this.barAngle, 0, 0);

        const brake = input.brake && !this.brakeWasPressed;
        this.brakeWasPressed = input.brake;
        if (line.bubble) {
            if (brake && riding) this.bubbleClosed = !this.bubbleClosed;
            if (!riding) this.bubbleClosed = false;
            this.bubbleAngle = approachAngle(this.bubbleAngle, this.bubbleClosed ? 0 : BUBBLE_OPEN, 70 * dt);
            this.riderChairBubble.setLocalEulerAngles(this.bubbleAngle, 0, 0);
        }
    }

    private rideChair(input: PlayerInput, pressed: boolean) {
        const line = this.ride!;
        if (line.kind === 'chair') this.updateRiderChair(line, input);
        if (this.waiting) {
            player.speed = 0;
            const gap = this.toLoading();
            player.chairWait = Math.max(0, gap / line.speed);
            if (gap > 0 && gap < line.loop - line.length) {
                this.setHint(line.kind === 'gondola' ? 'WAIT FOR THE CABIN' : 'WAIT FOR THE CHAIR');
                return;
            }
            this.waiting = false;
            player.chairWait = 0;
            showTrick('ENJOY THE RIDE', 2);
        }
        this.hintWhileRiding(input, pressed);

        const s = line.moverAt(this.mover);
        line.ropePoint(s, this.point);
        this.chairMatrix(this.point);
        const p = this.matrix.transformPoint(riderPosition(line), this.position);
        player.x = p.x; player.y = p.y; player.z = p.z;
        this.inHall(line, s, 1);
        player.heading = this.point.heading;
        player.speed = line.speed;

        if (s >= line.length - line.spec.unload) this.getOff();
    }

    // A cable car: wait for the cabin, get in, ride to the top station
    private rideTram(input: PlayerInput, pressed: boolean) {
        const line = this.ride!;
        const cabin = this.mover;
        if (this.waiting) {
            player.speed = 0;
            let wait = line.tramUntil(cabin, line.travel, false);
            if (wait > 0 && pressed) {
                // E: skip the wait (the cabin is in)
                line.travel += wait + 0.01;
                wait = 0;
            }
            if (wait > 0) {
                this.setHint(`THE NEXT CABIN COMES IN ${Math.ceil(wait)} S  ·  HOLD W TO HURRY  ·  E TO SKIP`);
                player.chairWait = 9;
                return;
            }
            this.waiting = false;
            player.chairWait = 0;
            showTrick('ALL ABOARD', 2);
            pressed = false;          // (that press was for the wait, not to skip the ride)
        }
        // in the cabin (it waits a little before it leaves)
        this.hintWhileRiding(input, pressed);
        this.tramMatrix(line, cabin);
        const p = this.matrix.transformPoint(TRAM_RIDER, this.position);
        this.inHall(line, line.tramAt(cabin, line.travel), cabin === 0 ? 1 : -1);
        player.x = p.x; player.y = p.y; player.z = p.z;
        player.heading = line.heading;
        player.speed = 0;

        // arrived: the cabin has started waiting at the top
        if (line.tramAt(cabin, line.travel) >= line.length - TRAM_STOP - 0.01) this.getOff();
    }

    private rideBar(input: PlayerInput, pressed: boolean) {
        const line = this.ride!;
        const half = line.gauge / 2;
        if (this.waiting) {
            player.speed = 0;
            const gap = this.toLoading();
            if (gap > 0.3 && gap < line.loop - line.length) {
                this.setHint(line.kind === 'platter' ? 'WAIT FOR THE PLATTER' : 'WAIT FOR THE T-BAR');
                return;
            }
            this.waiting = false;
            this.riderHanger.enabled = true;
            showTrick('HOLD ON', 1.5);
        }
        this.hintWhileRiding(input, pressed);

        // pulled up the track on your skis, under the cable
        const s = line.moverAt(this.mover);
        const a = Math.min(s, line.length);
        const spot = line.at(a, half);
        player.x = spot.x;
        player.z = spot.z;
        player.y = this.ground.surfaceHeight(spot.x, spot.z);
        player.heading = line.heading;
        player.speed = line.speed * (input.accelerate ? FAST_FORWARD : 1);
        player.airborne = false;

        // your bar: from the cable down to just behind your thighs
        const cableY = line.ropeY(a);
        const barY = player.y + 0.72;
        const length = Math.max(0.3, cableY - 0.6 - barY);
        this.riderHanger.setPosition(spot.x, cableY, spot.z);
        this.riderHanger.setEulerAngles(0, line.heading, 0);
        this.riderPole.setLocalPosition(0, -0.6, 0);
        this.riderPole.setLocalScale(1, length, 1);
        this.riderBar.setLocalPosition(0, -0.6 - length, -0.22);

        if (s >= line.length - TBAR_UNLOAD) this.getOff();
    }

    private hintWhileRiding(input: PlayerInput, pressed: boolean) {
        if (pressed && this.skipPhase === 'none') { this.skipPhase = 'out'; this.skipTimer = 0; }
        if (this.skipPhase !== 'none') this.setHint('');
        else if (input.accelerate) this.setHint('SPEEDING UP THE LIFT');
        else if (this.ride?.bubble) this.setHint(`HOLD W TO SPEED UP  ·  S TO ${this.bubbleClosed ? 'OPEN' : 'CLOSE'} THE BUBBLE  ·  E TO SKIP`);
        else this.setHint('HOLD W TO SPEED UP  ·  PRESS E TO SKIP THE RIDE');
    }

    // At the top: off the chair (or let go of the bar) and ski away
    private getOff() {
        const line = this.ride!;
        const chair = line.kind === 'chair';
        this.stopRiding();
        player.riding = false;
        player.towed = -1;

        if (line.spec.enclosed) {
            // out of the top station's side door
            const p = this.atDoor(line, true, 3);
            player.x = p.x; player.z = p.z;
            snapCamera();
        } else if (chair) {
            // step out to the side, away from the wheel and the other rope
            const p = line.at(line.length - CHAIR_UNLOAD - 2, line.gauge / 2 + 5);
            player.x = p.x; player.z = p.z;
        } else {
            const p = line.at(line.length - TBAR_UNLOAD + 3, line.gauge / 2 + 2.5);
            player.x = p.x; player.z = p.z;
        }
        player.y = this.ground.surfaceHeight(player.x, player.z);
        player.heading = this.ground.pisteHeading(player.x, player.z);
        player.speed = 3;
        player.airborne = false;
        player.verticalVelocity = 0;
        player.crashTimer = 0;
        player.chairWait = 0;
        const h = player.heading * Math.PI / 180;
        player.groundVerticalSpeed = player.speed * slopeAlong(player.x, player.z, Math.sin(h), Math.cos(h));
        showTrick(line.name, 2.5);
    }

    private stopRiding() {
        stowSkis(false);
        player.hall = 0;
        this.riderChair.enabled = false;
        this.ride = null;
        this.mover = -1;
        this.waiting = false;
        this.riderHanger.enabled = false;
        this.setHint('');
    }

    // Skipping the ride: fade to black, move the rope on, get off at the top
    private updateSkip(dt: number) {
        if (this.skipPhase === 'none') return;
        this.skipTimer += dt;
        if (this.skipPhase === 'out') {
            setFade(this.skipTimer / FADE_OUT);
            if (this.skipTimer >= FADE_OUT) {
                setFade(1);
                const line = this.ride;
                if (line && !this.waiting && line.kind === 'tram') {
                    // run the clock on until the cabin is in the top station
                    line.travel += line.tramUntil(this.mover, line.travel, true) + 0.01;
                } else if (line && !this.waiting) {
                    const unload = line.length - line.spec.unload;
                    line.travel += Math.max(0, unload - line.moverAt(this.mover) + 0.01);
                }
                this.skipPhase = 'black';
                this.skipTimer = 0;
            }
        } else if (this.skipPhase === 'black') {
            if (this.skipTimer >= BLACK) { this.skipPhase = 'in'; this.skipTimer = 0; snapCamera(); }
        } else {
            setFade(1 - this.skipTimer / FADE_IN);
            if (this.skipTimer >= FADE_IN) { setFade(0); this.skipPhase = 'none'; }
        }
    }
}

// Turn an angle towards a target by at most `step` degrees
function approachAngle(angle: number, target: number, step: number): number {
    return angle < target ? Math.min(target, angle + step) : Math.max(target, angle - step);
}
