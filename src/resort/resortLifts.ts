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

import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { liftMaterial, ropeMaterial, makeMaterial } from '../materials';
import { createNetTexture, createBeltTexture } from '../liftTextures';
import { addObstacle } from '../world/obstacles';
import { slopeAlong } from '../world/ground';
import { player } from '../player';
import { showHint, showTrick, setFade } from '../hud';
import { snapCamera } from '../camera';
import type { PlayerInput } from '../input';
import type { ResortGround } from './resortGround.ts';
import type { Lift } from './types.ts';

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
const STATION_LENGTH = 8;           // level rope through the station
const CHAIR_SPEED = 5;              // metres per second
const TBAR_SPEED = 3;
const TBAR_SPACING = 14;            // metres of cable between bars
const FAST_FORWARD = 10;            // ride speed-up while holding W

const CHAIR_LOAD_AT = 6;            // metres from the bottom wheel: where the chair picks you up
const TBAR_LOAD_AT = 3;             // ...and where the T-bar does
const CHAIR_UNLOAD = 3;             // metres before the top wheel: off the chair
const TBAR_UNLOAD = 8;              // metres before the top wheel: let go of the bar
const BOARDING_DISTANCE = 9;        // how close to the loading spot you must be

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
}

interface NetSegment { ax: number; az: number; bx: number; bz: number }

const VISIBLE_DISTANCE = 3500;      // chairs further away than this are not drawn or moved

// The chairs hang on the outside of the rope (local -x is the outside:
// the up rope is on the right of the way up, as the ride camera expects)
const OUTSIDE = -1;
const CHAIR_CENTRE = OUTSIDE * 0.35;
const SEAT_TOP = -HANGER_LENGTH + 0.045;
// where your feet go on a chair (in the chair's space)
const RIDER_POSITION = new pc.Vec3(CHAIR_CENTRE + 0.275, SEAT_TOP + 0.09 - 0.614, 0.2);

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

// Fade for skipping a ride
const FADE_OUT = 0.6, BLACK = 0.5, FADE_IN = 0.8;

type Kind = 'chair' | 'tbar' | 'platter';

interface Support { a: number; y: number; tower: boolean }

interface RopePoint { x: number; y: number; z: number; heading: number }

class LiftLine {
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
    readonly loadAt: number;
    travel = Math.random() * 1000;  // how far the rope has moved (metres)

    // drawing the chairs/bars
    matrices!: Float32Array;
    buffer!: pc.VertexBuffer;
    movers!: pc.Entity;
    // the middle of the line (to know when it is near the camera)
    readonly midX: number; readonly midZ: number;

    constructor(lift: Lift, kind: Kind, ground: ResortGround) {
        this.kind = kind;
        let points = lift.points;
        let towers = lift.towers;
        // the data should go bottom to top; make sure
        const [ax, az] = points[0], [ex, ez] = points[points.length - 1];
        if (ground.surfaceHeight(ax, az) > ground.surfaceHeight(ex, ez)) {
            points = [...points].reverse();
            towers = [...towers].reverse();
        }
        const [bx, bz] = points[0], [tx, tz] = points[points.length - 1];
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

        const typeName = kind === 'chair' ? 'CHAIRLIFT' : kind === 'tbar' ? 'T-BAR' : 'PLATTER LIFT';
        this.name = lift.name ? `${lift.name.toUpperCase()} ${typeName}` : typeName;
        this.gauge = kind === 'chair' ? CHAIR_GAUGE : TBAR_GAUGE;
        this.loadAt = kind === 'chair' ? CHAIR_LOAD_AT : TBAR_LOAD_AT;
        this.seats = kind === 'chair' ? (lift.occupancy >= 2 ? Math.min(8, lift.occupancy) : 4) : 1;
        this.speed = kind === 'chair' ? CHAIR_SPEED : TBAR_SPEED;
        this.spacing = kind === 'chair' ? Math.max(14, this.seats * 7) : TBAR_SPACING;
        this.loop = 2 * this.length + Math.PI * this.gauge;
        this.count = Math.max(1, Math.floor(this.loop / this.spacing));

        // The towers on the map, measured along the line
        const towerAt: number[] = [];
        points.forEach(([x, z], i) => {
            if (!towers[i]) return;
            const a = (x - bx) * this.dirX + (z - bz) * this.dirZ;
            if (a > STATION_LENGTH + 6 && a < this.length - STATION_LENGTH - 6) towerAt.push(a);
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
        const stationHeight = this.kind === 'chair' ? STATION_ROPE_HEIGHT : TBAR_STATION_HEIGHT;
        const towerHeight = this.kind === 'chair' ? CHAIR_TOWER_HEIGHT : TBAR_TOWER_HEIGHT;
        const clearance = this.kind === 'chair' ? CHAIR_CLEARANCE : TBAR_CLEARANCE;
        const maxSpan = this.kind === 'chair' ? MAX_CHAIR_SPAN : MAX_TBAR_SPAN;

        // Stations: the rope is level from the wheel to the station's end
        const bottomY = this.groundAt(ground, this.loadAt) + stationHeight;
        const topY = this.groundAt(ground, L - this.loadAt) + stationHeight;
        const list: Support[] = [
            { a: 0, y: bottomY, tower: false },
            { a: STATION_LENGTH, y: Math.max(bottomY, this.groundAt(ground, STATION_LENGTH) + stationHeight), tower: false }
        ];
        // towers, with extra ones where the map has long gaps
        const stops = [STATION_LENGTH, ...towerAt.sort((p, q) => p - q), L - STATION_LENGTH];
        for (let i = 1; i < stops.length; i++) {
            const from = stops[i - 1], to = stops[i];
            const extra = Math.ceil((to - from) / maxSpan) - 1;
            for (let k = 1; k <= extra; k++) {
                const a = from + (to - from) * k / (extra + 1);
                list.push({ a, y: this.groundAt(ground, a) + towerHeight, tower: true });
            }
            if (i < stops.length - 1) list.push({ a: to, y: this.groundAt(ground, to) + towerHeight, tower: true });
        }
        list.push({ a: L - STATION_LENGTH, y: Math.max(topY, this.groundAt(ground, L - STATION_LENGTH) + stationHeight), tower: false });
        list.push({ a: L, y: topY, tower: false });
        list.sort((p, q) => p.a - q.a);
        this.supports = list;

        // Make sure the rope clears the snow everywhere. Where it doesn't,
        // a long gap gets an extra tower at its worst point; a short gap
        // gets taller towers. (T-bars stay low: the bar has to reach you.)
        const minSpan = this.kind === 'chair' ? 90 : 35;
        const maxHeight = this.kind === 'chair' ? MAX_TOWER_HEIGHT : 12;
        for (let round = 0; round < 60; round++) {
            let changed = false;
            for (let i = 1; i < list.length && !changed; i++) {
                const s0 = list[i - 1], s1 = list[i];
                let worst = 0, worstAt = 0;
                for (let a = s0.a + 3; a < s1.a - 1; a += 4) {
                    // (near a station the rope comes down to the station's height)
                    const fromEnd = Math.min(a, L - a) - STATION_LENGTH;
                    const need = Math.min(clearance, stationHeight + Math.max(0, fromEnd) * 0.08);
                    const short = need - (this.ropeY(a) - this.groundAt(ground, a));
                    if (short > worst) { worst = short; worstAt = a; }
                }
                if (worst <= 0.05) continue;
                // (a new tower may go close to a station: real lifts often have one
                // just outside, where the ground rises)
                const room = this.kind === 'chair' ? 12 : 8;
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
    const chair = line.kind === 'chair';
    const radius = chair ? 0.38 : 0.17;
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

// A station at one end of the line (a = 0 bottom, a = length top)
function buildStation(b: MeshBuilder, line: LiftLine, top: boolean, ground: ResortGround) {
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
        });
        const roofMiddle = line.at(a + inward * (STATION_LENGTH / 2 + 0.25), 0);
        const roofY = y + 2.7;
        placed(b, roofMiddle.x, roofY, roofMiddle.z, line.heading, () => {
            b.addRoundedBox([0, 0, 0], [line.gauge + 3.4, 0.35, STATION_LENGTH + 3], 0.2, ROOF);
        });
        // its columns, outside both ropes
        for (const side of [-1, 1]) {
            for (const along of [-1, STATION_LENGTH + 1.5]) {   // (clear of the gates and the carpet)
                const p = line.at(a + inward * along, side * (half + 1.6));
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
    const hut = line.at(a - inward * 5, half + 2.5);
    const hutY = ground.surfaceHeight(hut.x, hut.z);
    placed(b, hut.x, hutY, hut.z, line.heading, () => {
        b.addRoundedBox([0, 0.9, 0], [2.6, 2.4, 2.6], 0.05, WOOD);
        b.addRoundedBox([0, 1.5, 0], [2.65, 0.9, 2.2], 0.05, GLASS);
        b.addRoundedBox([0, 2.35, 0], [3.2, 0.25, 3.2], 0.1, ROOF);
    });
    addObstacle(hut.x, hut.z, 1.6, 'THE LIFT HUT');
}

// A chair, hanging from its grip (at 0,0,0), facing +z
function buildChair(b: MeshBuilder, seats: number) {
    const cx = CHAIR_CENTRE;
    const width = seats * 0.5 + 0.2;
    b.addRoundedBox([0, 0.06, 0], [0.16, 0.22, 0.55], 0.3, DARK);
    b.addTube([[0, 0, 0], [cx, -0.3, 0], [cx, -1.45, 0], [cx, -1.75, -0.42]], 0.045, 8, STEEL);
    b.addBeam([cx - width / 2, -1.75, -0.42], [cx + width / 2, -1.75, -0.42], 0.035, STEEL);
    for (const end of [-1, 1]) {
        const x = cx + end * width / 2;
        b.addTube([[x, -1.75, -0.42], [x, -2.42, -0.36], [x, -2.42, 0.3]], 0.03, 6, STEEL);
        b.addBeam([x, -1.75, -0.42], [x, -1.25, -0.02], 0.028, STEEL, 6);     // safety bar (up)
        b.addBeam([x, -2.1, -0.36], [x, -2.1, 0.22], 0.03, DARK, 6);          // armrest
    }
    b.addBeam([cx - width / 2, -1.25, -0.02], [cx + width / 2, -1.25, -0.02], 0.028, STEEL, 6);
    b.addRoundedBox([cx, -HANGER_LENGTH, -0.02], [width - 0.04, 0.09, 0.56], 0.35, SEAT);
    b.transform = new pc.Mat4().setTRS(new pc.Vec3(cx, -2.06, -0.39), new pc.Quat().setFromEulerAngles(-12, 0, 0), pc.Vec3.ONE);
    b.addRoundedBox([0, 0, 0], [width - 0.04, 0.6, 0.07], 0.35, SEAT);
    b.addRoundedBox([0, 0.02, -0.05], [width, 0.66, 0.03], 0.3, RED);
    b.transform = null;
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
    private carpetMaterial!: pc.StandardMaterial;
    private beltOffset = 0;
    private beltSpeed = CARPET_SPEED;
    private readonly beltScroll = new pc.Vec2();

    // riding
    private ride: LiftLine | null = null;
    private mover = -1;             // which chair/bar you are on
    private waiting = false;        // at the loading spot, waiting for it
    private boardWasPressed = false;
    private hint = '';
    private skipPhase: 'none' | 'out' | 'black' | 'in' = 'none';
    private skipTimer = 0;

    // the bar you hold on a T-bar (drawn on its own: it stretches)
    private readonly riderHanger = new pc.Entity('Your T-bar');
    private readonly riderPole: pc.Entity;
    private readonly riderBar: pc.Entity;
    private riderBarKind: Kind = 'tbar';

    private readonly point: RopePoint = { x: 0, y: 0, z: 0, heading: 0 };
    private readonly matrix = new pc.Mat4();
    private readonly rotation = new pc.Quat();
    private readonly position = new pc.Vec3();
    private readonly hidden = new pc.Mat4().setTRS(pc.Vec3.ZERO, pc.Quat.IDENTITY, new pc.Vec3(0, 0, 0));

    constructor(ground: ResortGround) {
        this.ground = ground;
        const g = ground.resort.terrain;
        const maxX = g.minX + (g.columns - 1) * g.spacing, maxZ = g.minZ + (g.rows - 1) * g.spacing;
        const inside = ([x, z]: [number, number]) => x > g.minX + 50 && x < maxX - 50 && z > g.minZ + 50 && z < maxZ - 50;

        const device = app.graphicsDevice;
        const meshes = new Map<string, pc.Mesh>();
        const moverMesh = (kind: Kind, seats: number): pc.Mesh => {
            const key = `${kind}${seats}`;
            let mesh = meshes.get(key);
            if (!mesh) {
                const b = new MeshBuilder();
                if (kind === 'chair') buildChair(b, seats); else buildEmptyHanger(b, kind);
                mesh = b.toMesh(device);
                meshes.set(key, mesh);
            }
            return mesh;
        };

        const netBuilder = new MeshBuilder();
        const beltBuilder = new MeshBuilder();

        for (const lift of ground.resort.lifts) {
            const kind: Kind | null =
                lift.type === 'chair_lift' ? 'chair' :
                lift.type === 't-bar' || lift.type === 'drag_lift' || lift.type === 'j-bar' ? 'tbar' :
                lift.type === 'platter' ? 'platter' : null;
            if (!kind || lift.underground || lift.points.length < 2) continue;
            // out of service ("stillgelegt" / "disused"): no longer there to ride
            if (/stillgelegt|disused|abandoned/i.test(lift.name)) continue;
            if (!inside(lift.points[0] as [number, number]) || !inside(lift.points[lift.points.length - 1] as [number, number])) continue;
            const line = new LiftLine(lift, kind, ground);
            if (line.length < 60) continue;
            this.lines.push(line);

            // towers and stations: one mesh per lift
            const b = new MeshBuilder();
            for (const support of line.supports) if (support.tower) buildTower(b, line, support, ground);
            buildStation(b, line, false, ground);
            buildStation(b, line, true, ground);
            if (kind === 'chair') this.buildAccess(line, b, netBuilder, beltBuilder);
            makeEntity(`${line.name} towers`, b.toMesh(device), liftMaterial, true);

            // the rope loop
            const path: Vec3Tuple[] = [];
            const step = 8;
            for (let s = 0; s < line.loop; s += step) {
                line.ropePoint(s, this.point);
                path.push([this.point.x, this.point.y, this.point.z]);
            }
            // (extra points round the wheels, so they are round)
            const smooth: Vec3Tuple[] = [];
            for (let s = 0; s < line.loop; s += 0.5) {
                const L = line.length, arc = Math.PI * line.gauge / 2;
                const nearWheel = (s > L - 1 && s < L + arc + 1) || s > 2 * L + arc - 1 || s < 1;
                if (!nearWheel && s % step !== 0) continue;
                line.ropePoint(s, this.point);
                smooth.push([this.point.x, this.point.y, this.point.z]);
            }
            const rope = new MeshBuilder();
            rope.addTube(smooth, kind === 'chair' ? 0.035 : 0.022, 5, undefined, true);
            const ropeEntity = makeEntity(`${line.name} rope`, rope.toMesh(device), ropeMaterial, false);
            ropeEntity.render!.meshInstances[0].cull = false;

            // chairs or bars: one mesh drawn many times
            line.matrices = new Float32Array(line.count * 16);
            line.buffer = new pc.VertexBuffer(device, pc.VertexFormat.getDefaultInstancingFormat(device), line.count,
                { usage: pc.BUFFER_DYNAMIC, data: line.matrices });
            const instance = new pc.MeshInstance(moverMesh(kind, line.seats), liftMaterial);
            instance.setInstancing(line.buffer, true);
            instance.cull = false;
            line.movers = new pc.Entity(`${line.name} chairs`);
            line.movers.addComponent('render', { meshInstances: [instance], castShadows: kind === 'chair' });
            app.root.addChild(line.movers);
        }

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

        console.log(`ALPINE: ${this.lines.length} lifts (${this.lines.filter(l => l.kind === 'chair').length} chairlifts)`);
    }

    private setRiderBar(kind: Kind) {
        this.riderBarKind = kind;
        if (this.riderBar.render) this.riderBar.removeComponent('render');
        const bar = new MeshBuilder(); buildHangerBar(bar, kind);
        this.riderBar.addComponent('render', { meshInstances: [new pc.MeshInstance(bar.toMesh(app.graphicsDevice), liftMaterial)] });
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
            carpetStart: 0.4, carpetEnd: load.along + 0.3, gateOut: load.out + GATE_GAP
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

        // --- access gates between the funnel and the carpet ---
        const gateFrom = carpetStart, gateTo = carpetEnd - 0.4;
        for (const along of [gateFrom, (gateFrom + gateTo) / 2, gateTo]) {
            const base = line.at(along, gateOut);
            placed(solid, base.x, this.ground.surfaceHeight(base.x, base.z), base.z, line.heading, () => {
                solid.addRoundedBox([0, 0.55, 0], [0.32, 1.1, 0.42], 0.15, STEEL);
                solid.addRoundedBox([0, 1.12, 0], [0.36, 0.08, 0.46], 0.3, POST);
                solid.addRoundedBox([0, 1.0, 0], [0.34, 0.16, 0.2], 0.2, POST);          // card reader
                solid.addEllipsoid([0, 1.19, 0.1], [0.05, 0.04, 0.05], { color: GREEN_LIGHT });
            });
        }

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
        for (const net of this.nets) {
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
            if (distance > remaining + 0.5 && remaining / seconds <= CARPET_MAX_SPEED && distance < bestDistance) {
                best = i;
                bestDistance = distance;
            }
        }
        return best;
    }

    // Gliding through the gates onto a carpet?
    private enterCarpet(): boolean {
        for (const access of this.accesses) {
            const line = access.line;
            if (Math.abs(player.x - line.bx) > 40 || Math.abs(player.z - line.bz) > 40) continue;
            const here = this.toStation(line, player.x, player.z);
            const onCarpet = here.along > access.carpetStart - 0.2 && here.along < access.carpetEnd &&
                here.out > access.loadOut - CARPET_WIDTH / 2 - 0.2 && here.out < access.gateOut - 0.1;
            if (onCarpet && player.crashTimer <= 0) {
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

    // For the piste map and tests
    get all(): readonly LiftLine[] { return this.lines; }

    // Where to stand to get on a lift
    loadingSpot(line: LiftLine): { x: number; z: number } {
        if (line.kind === 'chair') {
            line.ropePoint(line.loadAt, this.point);
            this.chairMatrix(this.point);
            const p = this.matrix.transformPoint(RIDER_POSITION, this.position);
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
        this.updateSkip(dt);

        // Something else moved you (restart, the piste map): off the lift
        if (this.ride && !player.riding && player.towed < 0) this.stopRiding();

        for (const line of this.lines) {
            const fast = line === this.ride && !this.waiting && input.accelerate;
            line.travel += line.speed * (fast ? FAST_FORWARD : 1) * dt;
            const near = Math.hypot(line.midX - camera.x, line.midZ - camera.z) < VISIBLE_DISTANCE + line.length / 2;
            line.movers.enabled = near;
            if (near) this.placeMovers(line);
        }

        // the carpets' rubber belts keep rolling (the texture moves)
        this.beltOffset = (this.beltOffset - this.beltSpeed * dt / 0.5) % 1;
        this.carpetMaterial.diffuseMapOffset = this.beltScroll.set(0, this.beltOffset);
        this.carpetMaterial.update();

        const pressed = input.board && !this.boardWasPressed;
        this.boardWasPressed = input.board;

        if (!this.ride) {
            if (this.carpet) {
                if (player.onCarpet) { this.updateCarpet(dt); return; }
                this.carpet = null;           // (moved off it: restart, map)
                this.beltSpeed = CARPET_SPEED;
            }
            if (!player.airborne && !player.riding && player.towed < 0 && !player.onCarpet) {
                this.slideAlongNets();
                if (this.enterCarpet()) return;
            }
            this.offerRide(pressed);
            return;
        }
        if (this.ride.kind === 'chair') this.rideChair(input, pressed);
        else this.rideBar(input, pressed);
    }

    private placeMovers(line: LiftLine) {
        for (let i = 0; i < line.count; i++) {
            if (line === this.ride && i === this.mover && line.kind !== 'chair' && !this.waiting) {
                line.matrices.set(this.hidden.data, i * 16);     // drawn by riderHanger instead
                continue;
            }
            line.ropePoint(line.moverAt(i), this.point);
            line.matrices.set(this.chairMatrix(this.point).data, i * 16);
        }
        line.buffer.setData(line.matrices);
    }

    private setHint(text: string) {
        if (text !== this.hint) { this.hint = text; showHint(text); }
    }

    // Near the bottom of a lift? Show the way on, or offer a ride (E).
    private offerRide(pressed: boolean) {
        if (player.riding || player.onCarpet || player.towed >= 0 || player.airborne) return;
        let best: LiftLine | null = null, bestD = BOARDING_DISTANCE;
        for (const line of this.lines) {
            const spot = this.loadingSpot(line);
            const d = Math.hypot(player.x - spot.x, player.z - spot.z);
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
        if (gates && (!best || best === gates.line)) {
            this.setHint(`${gates.line.name}: SKI THROUGH THE GATES ONTO THE MOVING CARPET`);
        } else if (best) {
            this.setHint(canBoard ? `PRESS E TO TAKE THE ${best.name}` : `SLOW DOWN TO TAKE THE ${best.name}`);
        } else if (this.hint) {
            this.setHint('');
        }
        if (best && canBoard && pressed) this.board(best);
    }

    private board(line: LiftLine, chair = -1) {
        this.ride = line;
        this.waiting = true;
        const spot = this.loadingSpot(line);
        player.x = spot.x;
        player.z = spot.z;
        player.y = this.ground.surfaceHeight(spot.x, spot.z);
        player.heading = line.heading;
        player.speed = 0;
        player.carvingLean = 0;
        player.airRotation = 0;
        player.landedRotation = 0;
        player.airborne = false;
        if (line.kind === 'chair') player.riding = true;
        else player.towed = 1;

        // the next chair/bar to come round to the loading spot
        let best = 0, bestGap = Infinity;
        for (let i = 0; i < line.count; i++) {
            const gap = ((line.loadAt - line.moverAt(i)) % line.loop + line.loop) % line.loop;
            // (one that is only just past still scoops you up)
            const g = gap > line.loop - 1.5 ? gap - line.loop : gap;
            if (g < bestGap) { bestGap = g; best = i; }
        }
        this.mover = chair >= 0 && this.chairGap(line, chair) > -1.5 ? chair : best;
        if (line.kind !== 'chair' && this.riderBarKind !== line.kind) this.setRiderBar(line.kind);
    }

    // Metres the rider's chair/bar still has to go to reach the loading spot
    private toLoading(): number {
        const line = this.ride!;
        const gap = ((line.loadAt - line.moverAt(this.mover)) % line.loop + line.loop) % line.loop;
        return gap > line.loop - 1.5 ? gap - line.loop : gap;
    }

    private rideChair(input: PlayerInput, pressed: boolean) {
        const line = this.ride!;
        if (this.waiting) {
            player.speed = 0;
            const gap = this.toLoading();
            player.chairWait = Math.max(0, gap / line.speed);
            if (gap > 0 && gap < line.loop - line.length) {
                this.setHint('WAIT FOR THE CHAIR');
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
        const p = this.matrix.transformPoint(RIDER_POSITION, this.position);
        player.x = p.x; player.y = p.y; player.z = p.z;
        player.heading = this.point.heading;
        player.speed = line.speed;

        if (s >= line.length - CHAIR_UNLOAD) this.getOff();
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
        else this.setHint(input.accelerate ? 'SPEEDING UP THE LIFT' : 'HOLD W TO SPEED UP  ·  PRESS E TO SKIP THE RIDE');
    }

    // At the top: off the chair (or let go of the bar) and ski away
    private getOff() {
        const line = this.ride!;
        const chair = line.kind === 'chair';
        this.stopRiding();
        player.riding = false;
        player.towed = -1;

        if (chair) {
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
                if (line && !this.waiting) {
                    const unload = line.length - (line.kind === 'chair' ? CHAIR_UNLOAD : TBAR_UNLOAD);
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
