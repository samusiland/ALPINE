import * as pc from 'playcanvas';
import { app } from '../engine';
import { groundHeight, offPisteAmount } from '../world/ground';
import { player } from '../player';
import { trackMaterial } from '../materials';

// --------------------------------------------------
// SKI TRACKS
//
// Each ski leaves a "ribbon": a long thin strip of triangles lying on the
// snow. Both ribbons live in ONE mesh that is updated every frame, so the
// tracks cost a single draw call however long they are.
//
// The look depends on what the skis are doing:
//   carving      -> two thin, crisp grooves
//   skidding     -> a wider scraped band (braking, sliding turns)
//   hockey stop  -> a broad sideways scrape
//   deep powder  -> deeper, darker trenches
//
// Old track fades out gradually at the far end.
//
// What makes them look real: a small texture holds a cross-section of
// each kind of track (the carved groove with its shadowed wall and bright
// lip, the skid's fine scrape lines, the powder trench with its banks),
// so the edges are soft and shaded instead of a flat painted stripe, and
// it varies a little along the way, as real snow does. A carve gets
// wider and deeper the harder you're on edge.
// --------------------------------------------------

const POINTS_PER_TRACK = 2400;      // track points kept per ski (about 700 m)
const POINT_SPACING = 0.3;          // metres between track points
const SKI_OFFSET = 0.12;            // each ski's distance from the skier's centre
const TAIL_OFFSET = 0.8;            // the track starts at the ski tails, this far behind the boots
const LIFT = 0.025;                 // how far above the snow (avoids flickering)
const FADE_POINTS = 250;            // the oldest points fade out over this many

// Appearance of each kind of track: half-width (m), colour (0-255; the
// texture's shading goes on top), opacity, and which cross-section
// (see trackTexture: 0 groove, 1 scrape, 2 trench)
interface Look { halfWidth: number; color: number[]; alpha: number; profile: number }
const CARVE: Look = { halfWidth: 0.04, color: [160, 178, 208], alpha: 0.95, profile: 0 };
const SKID: Look = { halfWidth: 0.17, color: [226, 233, 244], alpha: 0.6, profile: 1 };
const HOCKEY: Look = { halfWidth: 0.6, color: [222, 230, 242], alpha: 0.7, profile: 1 };
// deep powder: feet together, both skis plough ONE wide blue-shadowed furrow
const POWDER: Look = { halfWidth: 0.24, color: [170, 188, 222], alpha: 0.9, profile: 2 };
const POWDER_SKI_OFFSET = 0.05;
// on rock: the edges scratch thin pale lines; falling leaves a scuffed smear
const ROCK_SCRATCH: Look = { halfWidth: 0.012, color: [196, 190, 182], alpha: 0.5, profile: 0 };
const ROCK_SMEAR: Look = { halfWidth: 0.32, color: [150, 144, 136], alpha: 0.28, profile: 1 };

// The texture: PROFILES cross-sections side by side (across the track),
// and REPEAT metres of track from top to bottom (along it)
const PROFILES = 4;
const PROFILE_PIXELS = 64, PAD = 5;
const TEXTURE_HEIGHT = 256;
const REPEAT = 6;
const CARVE_WIDEST = 2.2;           // a carve at full lean is this much wider

const SKIS = 2;
const VERTEX_COUNT = SKIS * POINTS_PER_TRACK * 2;

// Stored data for every track point (left and right edge of the ribbon)
const edgePositions = new Float32Array(VERTEX_COUNT * 3);
const pointColors = new Float32Array(SKIS * POINTS_PER_TRACK * 4);   // r, g, b, alpha
const pointUv = new Float32Array(SKIS * POINTS_PER_TRACK * 2);       // profile, metres along

// Arrays sent to the graphics card each frame
const positions = new Float32Array(VERTEX_COUNT * 3);
const colors = new Uint8Array(VERTEX_COUNT * 4);
const uvs = new Float32Array(VERTEX_COUNT * 2);
let travelled = 0;                    // metres of track laid (for the texture along it)

let mesh: pc.Mesh;
let head = 0;                         // newest point (same for both skis)
let pointCount = 0;
let breakPending = true;              // start a fresh track (after a jump or restart)
const lastPoint = [new pc.Vec3(), new pc.Vec3()];

function vertexIndex(ski: number, point: number, side: number): number {
    return (ski * POINTS_PER_TRACK + point) * 2 + side;
}

export function createSkiTracks() {
    // The triangles never change: each point connects to the next one
    const indices = new Uint32Array(SKIS * POINTS_PER_TRACK * 6);
    let k = 0;

    for (let ski = 0; ski < SKIS; ski++) {
        for (let point = 0; point < POINTS_PER_TRACK; point++) {
            const next = (point + 1) % POINTS_PER_TRACK;
            const a = vertexIndex(ski, point, 0);
            const b = vertexIndex(ski, point, 1);
            const c = vertexIndex(ski, next, 0);
            const d = vertexIndex(ski, next, 1);

            indices[k++] = a; indices[k++] = b; indices[k++] = c;
            indices[k++] = c; indices[k++] = b; indices[k++] = d;
        }
    }

    const normals = new Float32Array(VERTEX_COUNT * 3);
    for (let i = 0; i < VERTEX_COUNT; i++) normals[i * 3 + 1] = 1;

    mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setColors32(colors);
    mesh.setUvs(0, uvs);
    mesh.setIndices(indices);
    mesh.update();

    const texture = trackTexture();
    trackMaterial.diffuseMap = texture;
    trackMaterial.opacityMap = texture;
    trackMaterial.opacityMapChannel = 'a';
    trackMaterial.update();
    const meshInstance = new pc.MeshInstance(mesh, trackMaterial);
    meshInstance.cull = false;        // the tracks can be anywhere: always draw them

    const entity = new pc.Entity('Ski Tracks');
    entity.addComponent('render', {
        meshInstances: [meshInstance],
        castShadows: false
    });
    app.root.addChild(entity);
}

// Start a fresh track (e.g. after landing a jump or restarting)
export function resetSkiTracks() {
    breakPending = true;
}

// Stores one point of one ski's track
function writePoint(
    ski: number, slot: number,
    x: number, z: number,
    sideX: number, sideZ: number,
    look: Look,
    alpha: number
) {
    // (a carve: wider the harder you're on edge)
    const halfWidth = look === CARVE ? look.halfWidth * (1 + (CARVE_WIDEST - 1) * Math.min(1, Math.abs(player.carvingLean) / 35)) : look.halfWidth;
    for (let side = 0; side < 2; side++) {
        const sign = side === 0 ? -1 : 1;
        const ex = x + sideX * halfWidth * sign;
        const ez = z + sideZ * halfWidth * sign;
        const v = vertexIndex(ski, slot, side) * 3;

        edgePositions[v] = ex;
        edgePositions[v + 1] = groundHeight(ex, ez) + LIFT;
        edgePositions[v + 2] = ez;
    }

    const c = (ski * POINTS_PER_TRACK + slot) * 4;
    pointColors[c] = look.color[0];
    pointColors[c + 1] = look.color[1];
    pointColors[c + 2] = look.color[2];
    pointColors[c + 3] = alpha;
    const u = (ski * POINTS_PER_TRACK + slot) * 2;
    pointUv[u] = look.profile;
    pointUv[u + 1] = travelled;
}

// Copies a point into another slot, invisible (used to break the ribbon)
function copyPointInvisible(ski: number, from: number, to: number) {
    for (let side = 0; side < 2; side++) {
        const a = vertexIndex(ski, from, side) * 3;
        const b = vertexIndex(ski, to, side) * 3;
        edgePositions[b] = edgePositions[a];
        edgePositions[b + 1] = edgePositions[a + 1];
        edgePositions[b + 2] = edgePositions[a + 2];
    }
    pointColors[(ski * POINTS_PER_TRACK + to) * 4 + 3] = 0;
}

function nextSlot(slot: number): number {
    return (slot + 1) % POINTS_PER_TRACK;
}

// How the track should look right now.
// Turning carves the same thin lines as skiing straight;
// only braking scrapes the snow.
function currentLook(braking: boolean, hockeyStopping: boolean) {
    if (player.onRock > 0.5) return player.crashTimer > 0 ? ROCK_SMEAR : ROCK_SCRATCH;
    if (hockeyStopping) return HOCKEY;
    if (braking) return SKID;

    return offPisteAmount(player.x, player.z) > 0.5 ? POWDER : CARVE;
}

export function updateSkiTracks(braking: boolean, hockeyStopping: boolean) {
    if (player.speed < 0.3 && !breakPending) {
        // Standing still: nothing new to draw
        return;
    }

    const headingRadians = player.heading * Math.PI / 180;
    const forwardX = Math.sin(headingRadians);
    const forwardZ = Math.cos(headingRadians);
    // "Right" is perpendicular to the direction of travel
    const rightX = forwardZ;
    const rightZ = -forwardX;

    const look = currentLook(braking, hockeyStopping);

    // In a hockey stop both skis scrape one wide band
    const skiOffset = hockeyStopping ? 0.1 : look === POWDER ? POWDER_SKI_OFFSET : SKI_OFFSET;

    // The track begins behind the skis (at the tails), never on top of them
    const trackX = player.x - forwardX * TAIL_OFFSET;
    const trackZ = player.z - forwardZ * TAIL_OFFSET;

    for (let ski = 0; ski < SKIS; ski++) {
        const sign = ski === 0 ? -1 : 1;
        const x = trackX + rightX * skiOffset * sign;
        const z = trackZ + rightZ * skiOffset * sign;

        if (breakPending) {
            if (pointCount > 0) {
                // Hide the join between the old track and the new one
                const afterOld = nextSlot(head);
                copyPointInvisible(ski, head, afterOld);
                if (ski === SKIS - 1) head = afterOld;
            }
            lastPoint[ski].set(x, 0, z);
            continue;
        }

        const distance = Math.hypot(x - lastPoint[ski].x, z - lastPoint[ski].z);

        // Keep the newest point glued to the skis so the track reaches them
        writePoint(ski, head, x, z, rightX, rightZ, look, look.alpha);

        if (distance >= POINT_SPACING && ski === SKIS - 1) {
            // Both skis move together: commit a new point for both
            for (let s = 0; s < SKIS; s++) {
                const sx = trackX + rightX * skiOffset * (s === 0 ? -1 : 1);
                const sz = trackZ + rightZ * skiOffset * (s === 0 ? -1 : 1);
                lastPoint[s].set(sx, 0, sz);
            }
            head = nextSlot(head);
            pointCount = Math.min(POINTS_PER_TRACK, pointCount + 1);
            travelled = (travelled + distance) % 10000;

            for (let s = 0; s < SKIS; s++) {
                const sx = trackX + rightX * skiOffset * (s === 0 ? -1 : 1);
                const sz = trackZ + rightZ * skiOffset * (s === 0 ? -1 : 1);
                writePoint(s, head, sx, sz, rightX, rightZ, look, look.alpha);
            }
        }
    }

    if (breakPending) {
        // Two points at the landing spot: an invisible one that closes the
        // gap (so nothing is drawn across the jump), then the first real
        // point of the new track, which follows the skis from here on.
        for (const alpha of [0, look.alpha]) {
            head = nextSlot(head);
            pointCount = Math.min(POINTS_PER_TRACK, pointCount + 1);
            for (let ski = 0; ski < SKIS; ski++) {
                const sign = ski === 0 ? -1 : 1;
                writePoint(ski, head,
                    trackX + rightX * skiOffset * sign, trackZ + rightZ * skiOffset * sign,
                    rightX, rightZ, look, alpha);
            }
        }
        breakPending = false;
    }

    uploadTracks();
}

// Builds the arrays for the graphics card, fading out the oldest track
function uploadTracks() {
    // The slot just after the newest point is the oldest one. Hide it so
    // the ribbon doesn't connect the newest point to the oldest.
    const oldest = nextSlot(head);

    for (let ski = 0; ski < SKIS; ski++) {
        for (let point = 0; point < POINTS_PER_TRACK; point++) {
            const age = (head - point + POINTS_PER_TRACK) % POINTS_PER_TRACK;
            const fromEnd = POINTS_PER_TRACK - 1 - age;
            const fade = point === oldest ? 0 : Math.min(1, fromEnd / FADE_POINTS);

            const c = (ski * POINTS_PER_TRACK + point) * 4;
            const alpha = pointColors[c + 3] * fade * 255;
            const t = (ski * POINTS_PER_TRACK + point) * 2;
            const profile = pointUv[t], along = pointUv[t + 1] / REPEAT;

            for (let side = 0; side < 2; side++) {
                const v = vertexIndex(ski, point, side);
                positions[v * 3] = edgePositions[v * 3];
                positions[v * 3 + 1] = edgePositions[v * 3 + 1];
                positions[v * 3 + 2] = edgePositions[v * 3 + 2];

                colors[v * 4] = pointColors[c];
                colors[v * 4 + 1] = pointColors[c + 1];
                colors[v * 4 + 2] = pointColors[c + 2];
                colors[v * 4 + 3] = alpha;
                // across: this kind's cross-section, edge to edge
                uvs[v * 2] = (profile * PROFILE_PIXELS + PAD + side * (PROFILE_PIXELS - 2 * PAD)) / (PROFILES * PROFILE_PIXELS);
                uvs[v * 2 + 1] = along;
            }
        }
    }

    // The ring of points is drawn as one ribbon, so the newest point is
    // always joined to the oldest slot. Move that slot onto the newest
    // point (a strip of zero length draws nothing), and hide the slot
    // after it, otherwise a long line would stretch from the skier back
    // to wherever the oldest slot is (before the ring fills up, that's
    // the world origin near the start of the run).
    const afterOldest = nextSlot(oldest);
    for (let ski = 0; ski < SKIS; ski++) {
        for (let side = 0; side < 2; side++) {
            const from = vertexIndex(ski, head, side) * 3;
            const to = vertexIndex(ski, oldest, side) * 3;
            positions[to] = positions[from];
            positions[to + 1] = positions[from + 1];
            positions[to + 2] = positions[from + 2];
            colors[vertexIndex(ski, oldest, side) * 4 + 3] = 0;
            colors[vertexIndex(ski, afterOldest, side) * 4 + 3] = 0;
        }
    }

    mesh.setPositions(positions);
    mesh.setColors32(colors);
    mesh.setUvs(0, uvs);
    mesh.update(pc.PRIMITIVE_TRIANGLES, false);
}

// ---------- THE TEXTURE ----------
// Brightness (the shading of the snow's shape) and opacity across each
// kind of track, with a little irregularity along it:
//   0 GROOVE  a carved edge: a narrow cut, its far wall in shadow, the
//             snow it pushed up a bright lip beside it
//   1 SCRAPE  a skid: a smooth band of fine lines along the way you slid,
//             fading out at the sides
//   2 TRENCH  powder: a deep furrow, dark in the bottom, with bright
//             banks of thrown-up snow at the edges
function trackTexture(): pc.Texture {
    const width = PROFILES * PROFILE_PIXELS, height = TEXTURE_HEIGHT;
    const data = new Uint8Array(width * height * 4);
    // smooth random numbers (repeating) for the irregularity
    const noise = (n: number, period: number, seed: number) => {
        const i = Math.floor(n), f = n - i, s = f * f * (3 - 2 * f);
        const h = (k: number) => { const x = Math.sin(((k % period + period) % period) * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); };
        return h(i) + (h(i + 1) - h(i)) * s;
    };
    const lines = Array.from({ length: PROFILE_PIXELS }, (_, i) => noise(i * 0.9, PROFILE_PIXELS, 7));
    for (let y = 0; y < height; y++) {
        const along = y / height;
        // (wobbles along the track: a few per repeat, and fine grain)
        const slow = noise(along * 6, 6, 1), grain = noise(along * 90, 90, 2);
        for (let x = 0; x < width; x++) {
            const profile = Math.floor(x / PROFILE_PIXELS);
            const t = Math.max(0, Math.min(1, (x % PROFILE_PIXELS - PAD) / (PROFILE_PIXELS - 2 * PAD)));   // 0..1 across
            const d = Math.abs(t - 0.5) * 2;                                // 0 middle .. 1 edge
            let light = 1, alpha = 0;
            if (profile === 0) {
                // groove: dark cut a little off-centre, shadow wall, lip
                const cut = Math.exp(-(((t - 0.45) / 0.16) ** 2));
                const lip = Math.exp(-(((t - 0.78) / 0.12) ** 2));
                light = 1 - 0.5 * cut + 0.22 * lip;
                alpha = Math.max(cut, lip * 0.7) * (0.85 + 0.15 * slow);
            } else if (profile === 1) {
                // scrape: fine lines along, soft sides
                light = 0.92 + 0.1 * lines[x % PROFILE_PIXELS] + 0.04 * grain;
                alpha = (1 - d ** 3) * (0.7 + 0.3 * slow) * (0.8 + 0.2 * lines[(x * 7) % PROFILE_PIXELS]);
            } else if (profile === 2) {
                // trench: shadowed bottom, walls, bright banks
                const bottom = 1 - d * d;
                const bank = Math.exp(-(((d - 0.85) / 0.14) ** 2));
                light = 0.62 + 0.25 * d + 0.35 * bank - 0.05 * grain;
                alpha = Math.min(1, bottom * 0.95 + bank * 0.8) * (0.9 + 0.1 * slow);
            }
            const i = (y * width + x) * 4;
            const v = Math.max(0, Math.min(255, Math.round(light * 230)));
            data[i] = data[i + 1] = data[i + 2] = v;
            data[i + 3] = Math.max(0, Math.min(255, Math.round(alpha * 255)));
        }
    }
    const texture = new pc.Texture(app.graphicsDevice, {
        width, height, format: pc.PIXELFORMAT_RGBA8, mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_REPEAT, anisotropy: 8
    });
    texture.lock().set(data);
    texture.unlock();
    return texture;
}
