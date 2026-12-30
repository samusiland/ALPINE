import * as pc from 'playcanvas';
import { app, sun } from '../engine';
import { groundHeight, drawnLift, offPisteAmount } from '../world/ground';
import { player } from '../player';
import { trackMaterial } from '../materials';
import { skiTrackStart } from '../skier';

// --------------------------------------------------
// SKI TRACKS
//
// Each ski leaves "ribbons": long thin strips of triangles lying on the
// snow. All of them live in ONE mesh, so the tracks cost a single draw
// call however long they are.
//
// A real track is a dent in the snow, not a line painted on it: the snow
// is the same white, only its shape changes. So the ribbons don't have a
// colour of their own. They are SHADING laid over the snow (multiplied
// onto it, see trackMaterial): across each track, seven points:
//
//     edge   lip   wall   floor   wall   lip   edge
//      |      /\     \     ___     /     /\     |
//
// and each is lit as its slope faces the sun: the wall turned to the sun
// a little brighter, the one turned away in shade, the floor a touch
// darker (less sky reaches into it), the lip of pushed-up snow catching
// the light. The snow underneath keeps its own colour, its corduroy, the
// mountains' shadows, the evening light: the tracks match it everywhere.
// In flat light (cloud, dusk) they all but disappear, as real ones do.
//
// The look depends on what the skis are doing:
//   carving      -> two narrow, steep-walled grooves
//   skidding     -> a wide, shallow pressed band (braking, sliding turns)
//   hockey stop  -> a broad sideways scrape, a pile of snow at its edge
//   deep powder  -> two deep trenches side by side, one per ski
//
// Each ski draws three LAYERS on top of each other: the carved groove,
// the skid's scrape and the powder trench. Only the one that fits is
// seen, but they fade into each other over a metre or two (skiing from
// the piste into powder the grooves sink into trenches, rather than
// changing on the spot).
// --------------------------------------------------

const POINTS_PER_TRACK = 2400;      // track points kept per ribbon (about 700 m)
const POINT_SPACING = 0.3;          // metres between track points
const FALL_OFFSET = 0.8;            // tumbling (the skis are anywhere): this far behind you
const SLED_BACK = 0.4, SLED_RUNNERS = 0.2;     // a sled's runners (resort/sledRuns.ts): where they end, how far to each side
const WIDEST_STANCE = 0.6;          // metres from your middle: no ski's track is further out than this
const TELEPORT = 15;                // metres moved between two frames that can't be skiing
const LIFT = 0.025;                 // how far above the snow (avoids flickering)

// The shape of each kind of track: half-width (m), each ski's distance
// from the skier's middle, how steep its walls and its lips are
// (degrees), how much darker its floor is (1 = not at all), how strong
// it is, and a tint (rock: pale scratches, a dark smear)
export interface Look { halfWidth: number; offset: number; wall: number; lip: number; floor: number; strength: number; tint: number }
const CARVE: Look = { halfWidth: 0.055, offset: 0.12, wall: 55, lip: 18, floor: 0.9, strength: 1, tint: 1 };
const SKID: Look = { halfWidth: 0.17, offset: 0.12, wall: 13, lip: 8, floor: 0.97, strength: 1, tint: 1 };
const HOCKEY: Look = { halfWidth: 0.6, offset: 0.1, wall: 7, lip: 16, floor: 0.98, strength: 0.9, tint: 1 };
// deep powder: a trench for each ski, close together (feet together in
// powder), a thin ridge of snow left between them
const POWDER: Look = { halfWidth: 0.13, offset: 0.12, wall: 58, lip: 22, floor: 0.78, strength: 1, tint: 1 };
// on rock: the edges scratch thin pale lines; falling leaves a scuffed smear
const ROCK_SCRATCH: Look = { halfWidth: 0.012, offset: 0.12, wall: 0, lip: 0, floor: 1, strength: 0.5, tint: 1.3 };
const ROCK_SMEAR: Look = { halfWidth: 0.32, offset: 0.12, wall: 0, lip: 0, floor: 1, strength: 0.3, tint: 0.85 };
const CARVE_WIDEST = 1.8;           // a carve at full lean is this much wider (and deeper)

// How quickly the layers fade into each other (metres skied)
const GROOVE_BLEND = 1.0, SCRAPE_BLEND = 0.5, TRENCH_BLEND = 2.5;
const BLEND_METRES = [GROOVE_BLEND, SCRAPE_BLEND, TRENCH_BLEND];

// Across a track: where its seven points are (edge to edge, -1..1)
const ACROSS = [-1, -0.74, -0.44, 0, 0.44, 0.74, 1];
export const COLUMNS = ACROSS.length;
const NEUTRAL = 128;                // the colour that leaves the snow as it is (x2: see trackMaterial)

const SKIS = 2;
const LAYERS = 3;                   // groove, scrape, trench
const RIBBONS = SKIS * LAYERS;      // ribbon = layer * SKIS + ski
const VERTEX_COUNT = RIBBONS * POINTS_PER_TRACK * COLUMNS;

// What is sent to the graphics card (written as the points are laid)
const positions = new Float32Array(VERTEX_COUNT * 3);
const colors = new Uint8Array(VERTEX_COUNT * 4).fill(NEUTRAL);
let travelled = 0;                    // metres of track laid (for its irregularity)

let mesh: pc.Mesh;
let head = 0;                         // newest point (the same for every ribbon)
let pointCount = 0;
let breakPending = true;              // start a fresh track (after a jump or restart)
let changed = false;
const lastCentre = new pc.Vec3();     // where the last point was laid
const weights = [1, 0, 0];            // how much of each layer shows now
const lastPosition = new pc.Vec3();   // (for the blending: how far you moved)
const back = [FALL_OFFSET, FALL_OFFSET];     // how far behind you each ski's track starts now
const aside = [-0.12, 0.12];          // ...and how far to the side, each ski's
const start = new pc.Vec3();

function vertexIndex(ribbon: number, point: number, column: number): number {
    return (ribbon * POINTS_PER_TRACK + point) * COLUMNS + column;
}

// The triangles between two rows of points across a track
export function stripIndices(indices: Uint32Array | number[], k: number, a: number, b: number): number {
    for (let col = 0; col < COLUMNS - 1; col++) {
        const p = a + col, q = a + col + 1, r = b + col, s = b + col + 1;
        indices[k++] = p; indices[k++] = q; indices[k++] = r;
        indices[k++] = r; indices[k++] = q; indices[k++] = s;
    }
    return k;
}

export function createSkiTracks() {
    // The triangles never change: each point connects to the next one
    const indices = new Uint32Array(RIBBONS * POINTS_PER_TRACK * (COLUMNS - 1) * 6);
    let k = 0;
    for (let ribbon = 0; ribbon < RIBBONS; ribbon++) {
        for (let point = 0; point < POINTS_PER_TRACK; point++) {
            const next = (point + 1) % POINTS_PER_TRACK;
            k = stripIndices(indices, k, vertexIndex(ribbon, point, 0), vertexIndex(ribbon, next, 0));
        }
    }

    mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(positions);
    mesh.setColors32(colors);
    mesh.setIndices(indices);
    mesh.update();

    const meshInstance = new pc.MeshInstance(mesh, trackMaterial);
    meshInstance.cull = false;        // the tracks can be anywhere: always draw them

    const entity = new pc.Entity('Ski Tracks');
    entity.addComponent('render', {
        meshInstances: [meshInstance],
        castShadows: false
    });
    app.root.addChild(entity);
    // (sent to the graphics card once a frame at most, as the game draws)
    app.on('prerender', upload);
}

// Start a fresh track (e.g. after landing a jump or restarting)
export function resetSkiTracks() {
    breakPending = true;
}

// ---------- THE SHADING ----------
// The light on a bit of the track's slope, against the light on the flat
// snow around it: the sky's light all round (less down in a groove) and
// the sun's, by how squarely the slope faces it

const SKY = 0.55;                    // the sky's light, against full sun's 1
const toSun = new pc.Vec3();
let sunlight = 0;
let sunCheckedAt = -1;

export function readSun() {
    // (once a second is plenty: the sun moves slowly)
    const now = performance.now();
    if (now - sunCheckedAt < 1000) return;
    sunCheckedAt = now;
    toSun.copy(sun.up).normalize();
    const intensity = sun.light?.enabled === false ? 0 : sun.light?.intensity ?? 0;
    sunlight = Math.min(1.2, intensity / 3.2) * Math.max(0, Math.min(1, toSun.y / 0.08));
}

// A smooth, repeating wobble along the track (snow is never even)
function wobble(along: number): number {
    const i = Math.floor(along), f = along - i, s = f * f * (3 - 2 * f);
    const h = (k: number) => { const x = Math.sin(k * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    return h(i) + (h(i + 1) - h(i)) * s;
}

// The shading at each of the seven points across a track at (x, z):
// right = (rx, rz), the ground's slope there = (nx, ny, nz), fills `out`
// with the brightness (1 = the snow as it is)
const shade = new Float32Array(COLUMNS);
function shadeAcross(look: Look, depth: number, rx: number, rz: number, nx: number, ny: number, nz: number) {
    const flat = SKY + sunlight * Math.max(0, nx * toSun.x + ny * toSun.y + nz * toSun.z);
    const lit = (tilt: number, toward: number, sky: number) => {
        // the slope turned `tilt` degrees about the track's line, its
        // face turned towards +right (toward 1) or -right (toward -1)
        const t = Math.tan(tilt * depth * Math.PI / 180) * toward;
        const ax = nx + rx * t, ay = ny, az = nz + rz * t;
        const length = Math.hypot(ax, ay, az);
        return (SKY * sky + sunlight * Math.max(0, (ax * toSun.x + ay * toSun.y + az * toSun.z) / length)) / Math.max(0.05, flat);
    };
    const floor = 1 - (1 - look.floor) * depth;
    const wallSky = (1 + floor) / 2;
    shade[0] = shade[6] = 1;
    // the lips: snow pushed up, their outer side turned away from the track
    shade[1] = lit(look.lip, -1, 1);
    shade[5] = lit(look.lip, 1, 1);
    // the walls, turned in towards the middle
    shade[2] = lit(look.wall, 1, wallSky);
    shade[4] = lit(look.wall, -1, wallSky);
    // the floor: as flat as the snow around, but less of the sky reaches it
    shade[3] = lit(0, 1, floor);
    for (let c = 0; c < COLUMNS; c++) shade[c] = Math.max(0.35, Math.min(1.6, shade[c])) * (c === 0 || c === 6 ? 1 : look.tint);
}

// Writes one row across a track into the arrays: centre (x, z), right
// = (rx, rz), how visible (0..1)
export function writeRow(pos: Float32Array, col: Uint8Array, first: number, x: number, z: number, rx: number, rz: number, look: Look, visible: number, along: number) {
    const amount = Math.max(0, Math.min(1, visible * look.strength));
    if (amount < 0.004) {
        // (a layer that isn't showing now: only somewhere to be, for its
        // ribbon to carry on from, plain snow)
        const y = groundHeight(x, z) + drawnLift(x, z) + LIFT;
        for (let c = 0; c < COLUMNS; c++) {
            const v = (first + c) * 3, k = (first + c) * 4;
            pos[v] = x; pos[v + 1] = y; pos[v + 2] = z;
            col[k] = col[k + 1] = col[k + 2] = NEUTRAL;
        }
        return;
    }
    // a carve: wider and deeper the harder you're on edge
    const lean = look === CARVE ? Math.min(1, Math.abs(player.carvingLean) / 35) : 0;
    const halfWidth = look.halfWidth * (1 + (CARVE_WIDEST - 1) * lean);
    // the slope of the snow there
    const e = 0.5;
    const dx = groundHeight(x + e, z) - groundHeight(x - e, z), dz = groundHeight(x, z + e) - groundHeight(x, z - e);
    const length = Math.hypot(dx, 2 * e, dz);
    // (a little deeper and shallower along the way)
    const depth = (0.75 + 0.5 * wobble(along * 0.8)) * (0.85 + 0.3 * lean);
    shadeAcross(look, Math.min(1.25, depth), rx, rz, -dx / length, 2 * e / length, -dz / length);
    for (let c = 0; c < COLUMNS; c++) {
        const ex = x + rx * halfWidth * ACROSS[c], ez = z + rz * halfWidth * ACROSS[c];
        const v = (first + c) * 3;
        pos[v] = ex;
        // (on the snow as it is drawn: its flat triangles can be a few
        // centimetres above the smooth surface, and would hide the track)
        pos[v + 1] = groundHeight(ex, ez) + drawnLift(ex, ez) + LIFT;
        pos[v + 2] = ez;
        const value = Math.round(NEUTRAL * (1 + (shade[c] - 1) * amount));
        const k = (first + c) * 4;
        col[k] = col[k + 1] = col[k + 2] = Math.max(0, Math.min(255, value));
        col[k + 3] = 255;
    }
}

// Copies a point into another slot, invisible (used to break the ribbon)
function copyPointInvisible(ribbon: number, from: number, to: number) {
    for (let c = 0; c < COLUMNS; c++) {
        const a = vertexIndex(ribbon, from, c) * 3, b = vertexIndex(ribbon, to, c) * 3;
        positions[b] = positions[a];
        positions[b + 1] = positions[a + 1];
        positions[b + 2] = positions[a + 2];
        const k = vertexIndex(ribbon, to, c) * 4;
        colors[k] = colors[k + 1] = colors[k + 2] = NEUTRAL;
    }
}

function nextSlot(slot: number): number {
    return (slot + 1) % POINTS_PER_TRACK;
}

// Which look each layer has now, and how much of each there should be
// (turning carves the same thin lines as skiing straight; only braking
// scrapes the snow; in powder the skis cut trenches)
function layerLooks(braking: boolean, hockeyStopping: boolean): { looks: Look[]; targets: number[] } {
    const rock = player.onRock > 0.5;
    const groove = rock ? ROCK_SCRATCH : CARVE;
    const scrape = rock ? ROCK_SMEAR : hockeyStopping ? HOCKEY : SKID;
    // (deep snow fades in across the piste's edge)
    const off = offPisteAmount(player.x, player.z);
    const powder = rock ? 0 : Math.max(0, Math.min(1, (off - 0.25) / 0.5));
    // (braking in deep powder still leaves trenches, not a scrape)
    const scraping = rock ? (player.crashTimer > 0 ? 1 : 0) : hockeyStopping ? 1 : braking ? 1 - powder : 0;
    const trench = scraping >= 1 ? 0 : powder;
    return { looks: [groove, scrape, POWDER], targets: [Math.max(0, 1 - scraping - trench), scraping, trench] };
}

// How far the top of the ski is above the snow, at a point on its base
const SKI_THICK = 0.02;
function aboveSnow(p: pc.Vec3): number {
    return p.y + SKI_THICK - groundHeight(p.x, p.z) - drawnLift(p.x, p.z);
}

export function updateSkiTracks(braking: boolean, hockeyStopping: boolean) {
    // (moved far in one go: a teleport, a rescue, the map; start afresh
    // rather than draw a track all the way from where you were)
    if (!breakPending && Math.hypot(player.x - lastPosition.x, player.z - lastPosition.z) > TELEPORT) breakPending = true;
    if (player.speed < 0.3 && !breakPending) {
        // Standing still: nothing new to draw
        return;
    }
    readSun();

    const headingRadians = player.heading * Math.PI / 180;
    const forwardX = Math.sin(headingRadians);
    const forwardZ = Math.cos(headingRadians);
    // "Right" is perpendicular to the direction of travel
    const rightX = forwardZ;
    const rightZ = -forwardX;

    // the layers fade towards what they should be, over a metre or two
    const { looks, targets } = layerLooks(braking, hockeyStopping);
    const moved = breakPending ? 99 : Math.hypot(player.x - lastPosition.x, player.z - lastPosition.z);
    lastPosition.set(player.x, 0, player.z);
    for (let layer = 0; layer < LAYERS; layer++) {
        weights[layer] += (targets[layer] - weights[layer]) * (1 - Math.exp(-moved / BLEND_METRES[layer]));
    }

    // Each track comes out from under its own ski's tail, wherever the ski
    // is now: the stance is wider in a turn, and every pair has its length
    if (player.sledding || player.crashTimer > 0) {
        // (on a sled your feet are out in front: its runners make the tracks)
        const offset = player.sledding ? SLED_RUNNERS : CARVE.offset;
        back[0] = back[1] = player.sledding ? SLED_BACK : FALL_OFFSET;
        aside[0] = -offset; aside[1] = offset;
    } else {
        for (let ski = 0; ski < SKIS; ski++) {
            const side = ski === 0 ? -1 : 1;
            // (in deep snow the tails sink in: the trench starts where the
            // ski goes under, or there'd be a gap of smooth snow over them)
            const boot = aboveSnow(skiTrackStart(side, forwardX, forwardZ, start, 0));
            const tail = aboveSnow(skiTrackStart(side, forwardX, forwardZ, start));
            if (tail < 0) skiTrackStart(side, forwardX, forwardZ, start, boot > 0 ? boot / (boot - tail) : 0);
            const dx = start.x - player.x, dz = start.z - player.z;
            // (each ski its own: on skins they slide forward in turn. Never
            // back over the track just laid, as a ski swings straight again
            // or stands still while you walk on over it)
            const behind = -(dx * forwardX + dz * forwardZ);
            back[ski] = breakPending ? behind : Math.min(behind, back[ski] + moved * 0.9);
            aside[ski] = Math.max(-WIDEST_STANCE, Math.min(WIDEST_STANCE, dx * rightX + dz * rightZ));
        }
    }
    // (halfway between the two: how far the tracks have come)
    const middle = (back[0] + back[1]) / 2;
    const trackX = player.x - forwardX * middle;
    const trackZ = player.z - forwardZ * middle;

    const writeAll = (slot: number, visible: boolean) => {
        for (let layer = 0; layer < LAYERS; layer++) {
            const look = looks[layer];
            for (let ski = 0; ski < SKIS; ski++) {
                const ribbon = layer * SKIS + ski;
                writeRow(positions, colors, vertexIndex(ribbon, slot, 0),
                    player.x - forwardX * back[ski] + rightX * aside[ski], player.z - forwardZ * back[ski] + rightZ * aside[ski],
                    rightX, rightZ, look, visible ? weights[layer] : 0, travelled + ski * 3.7);
            }
        }
    };

    if (breakPending) {
        if (pointCount > 0) {
            // Hide the join between the old track and the new one
            const afterOld = nextSlot(head);
            for (let ribbon = 0; ribbon < RIBBONS; ribbon++) copyPointInvisible(ribbon, head, afterOld);
            head = afterOld;
        }
        // Two points at the landing spot: an invisible one that closes the
        // gap (so nothing is drawn across the jump), then the first real
        // point of the new track, which follows the skis from here on.
        for (const visible of [false, true]) {
            head = nextSlot(head);
            pointCount = Math.min(POINTS_PER_TRACK, pointCount + 1);
            writeAll(head, visible);
        }
        lastCentre.set(trackX, 0, trackZ);
        breakPending = false;
    } else {
        const distance = Math.hypot(trackX - lastCentre.x, trackZ - lastCentre.z);
        // Keep the newest point glued to the skis so the track reaches them
        writeAll(head, true);
        if (distance >= POINT_SPACING) {
            // far enough: that point stays, and a new one follows the skis
            lastCentre.set(trackX, 0, trackZ);
            head = nextSlot(head);
            pointCount = Math.min(POINTS_PER_TRACK, pointCount + 1);
            travelled = (travelled + distance) % 10000;
            writeAll(head, true);
        }
    }
    hideRingJoin();
    changed = true;
}

// The ring of points is drawn as one ribbon, so the newest point is
// always joined to the oldest slot. Move that slot onto the newest point
// (a strip of zero length draws nothing) and leave it plain snow, and
// the slot after it too: otherwise a long strip would stretch from the
// skier back to wherever the oldest slot is (before the ring fills up,
// the world origin). (The oldest track, about 700 m back, just ends.)
function hideRingJoin() {
    const oldest = nextSlot(head), afterOldest = nextSlot(oldest);
    for (let ribbon = 0; ribbon < RIBBONS; ribbon++) {
        for (let c = 0; c < COLUMNS; c++) {
            const from = vertexIndex(ribbon, head, c) * 3, to = vertexIndex(ribbon, oldest, c) * 3;
            positions[to] = positions[from];
            positions[to + 1] = positions[from + 1];
            positions[to + 2] = positions[from + 2];
            for (const slot of [oldest, afterOldest]) {
                const k = vertexIndex(ribbon, slot, c) * 4;
                colors[k] = colors[k + 1] = colors[k + 2] = NEUTRAL;
            }
        }
    }
}

// Sends the tracks to the graphics card (when they changed)
function upload() {
    if (!changed || !mesh) return;
    changed = false;
    mesh.setPositions(positions);
    mesh.setColors32(colors);
    mesh.update(pc.PRIMITIVE_TRIANGLES, false);
}

// A track someone else left in deep snow (a freerider on a powder day,
// resort/freeriders.ts): a trench for each ski along `path` (points about
// a metre apart), with the same look as your own. Fades in and out at
// its ends. One mesh per track, made once (or again as it grows).
export function powderTrackMesh(path: { x: number; z: number }[]): pc.Mesh {
    readSun();
    const n = path.length;
    const look = POWDER;
    const count = SKIS * n * COLUMNS;
    const pos = new Float32Array(count * 3);
    const col = new Uint8Array(count * 4).fill(NEUTRAL);
    const index: number[] = [];
    let along = 0;
    for (let i = 0; i < n; i++) {
        const a = path[Math.max(0, i - 1)], b = path[Math.min(n - 1, i + 1)];
        const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
        const fx = (b.x - a.x) / len, fz = (b.z - a.z) / len;
        const rx = fz, rz = -fx;
        if (i > 0) along += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
        const fade = Math.max(0, Math.min(1, i / 4, (n - 1 - i) / 4));
        for (let ski = 0; ski < SKIS; ski++) {
            const sign = ski === 0 ? -1 : 1;
            const first = (ski * n + i) * COLUMNS;
            writeRow(pos, col, first, path[i].x + rx * look.offset * sign, path[i].z + rz * look.offset * sign, rx, rz, look, fade, along + ski * 3.7);
            if (i > 0) stripIndices(index, index.length, first - COLUMNS, first);
        }
    }
    const m = new pc.Mesh(app.graphicsDevice);
    m.setPositions(pos);
    m.setColors32(col);
    m.setIndices(index);
    m.update();
    return m;
}
