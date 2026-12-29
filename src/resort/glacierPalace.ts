import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { canvasTexture } from '../liftTextures';
import { player, setIndoorWalk } from '../player';
import type { PlayerInput } from '../input';
import { setIndoorView, snapCamera } from '../camera';
import { stowSkis } from '../skier';
import { showTrick, setFade } from '../hud';
import { isMenuOpen } from '../menu';
import { setSnowfallHidden } from '../effects/snowfall';
import type { ResortGround } from './resortGround.ts';
import type { ResortLifts } from './resortLifts.ts';
import { buildSurface, noise, smin, type SurfaceData } from './surfaceNets.ts';
import { carveSculptures, matterhornRelief } from './iceSculptures.ts';
import { toLocal } from './geo.ts';

// --------------------------------------------------
// THE GLACIER PALACE
// Zermatt's real ice cave at the Matterhorn Glacier Paradise: tunnels
// and halls cut into the glacier about 15 m under the Breithorn plateau,
// reached from the Klein Matterhorn top station. Here: a portal beside
// the cable car's top station; press ENTER there and you go down into
// it (a short fade). Inside it's always below freezing: an entrance
// tunnel, a domed hall with an ice Matterhorn in the middle, and three
// side chambers with an ibex, an eagle and two marmots carved in ice.
// The walls are one seamless surface of glacier ice (from a smooth
// shape: see build), with the glacier's layers and white bubbly patches
// in the blue, lit by lamps set in the floor. ENTER at the door to go
// back up.
// --------------------------------------------------

const DEPTH = 15;                   // m of ice over the floor (at its shallowest)
const WALK = 1.4;                   // m/s
const TURN = 120;                   // degrees a second
const FADE = 0.35;                  // seconds to black and back
const CELL = 0.4;                   // m: the ice surface's grid
const PORTAL_REACH = 6;             // m from the portal to go in
const EYE = 1.75;

// Where it is: under the glacier plateau south of the summit (the
// cable car's top station is on the north side of the peak)
const PLATEAU = { x: 561, z: 3025 };
const SURVEY_N = 301;               // matterhorn.bin: heights across, and down

// ---------- the shape of the cave ----------
// Tunnels (between two points, arched) and chambers (domes), blended
// smoothly into one space. Local metres: x east, z south from the door,
// y up from the floor.
type Tube = { a: [number, number]; b: [number, number]; r: number };
type Room = { c: Vec3Tuple; r: Vec3Tuple };
const TUBES: Tube[] = [
    { a: [0, -0.2], b: [0, 22], r: 1.45 },          // the entrance tunnel
    { a: [-6, 36], b: [-18, 43], r: 1.35 },         // to the ibex
    { a: [6, 28], b: [17, 23], r: 1.35 },           // to the eagle...
    { a: [17, 23], b: [23, 29], r: 1.35 },
    { a: [1, 40], b: [2, 53], r: 1.3 }              // to the marmots
];
const ROOMS: Room[] = [
    { c: [0, 0.2, 32], r: [9, 4.8, 10] },           // the hall
    { c: [-22, 0.2, 46], r: [5, 3.8, 5] },
    { c: [25, 0.2, 35], r: [5.5, 4, 6] },
    { c: [2, 0.2, 57.5], r: [4.5, 3.5, 4.5] }
];
const TUBE_MIDDLE = 1.1, TUBE_TALL = 1.15;          // (a tunnel's arch: its middle's height, how much taller than wide)

// The sculptures: where, what, and how far you keep from them
const SCULPTURES = [
    // (facing: radians, 0 = +x; each turned to the way you come at it)
    { x: 0, z: 32, name: 'THE MATTERHORN (TERRAIN © SWISSTOPO)', radius: 1.9, facing: Math.atan2(-3.8, -2.4) },
    { x: -22.5, z: 46.5, name: 'AN IBEX', radius: 1.2, facing: 0 },
    { x: 25.5, z: 35.5, name: 'A GOLDEN EAGLE', radius: 1.2, facing: -Math.PI / 2 },
    { x: 2, z: 58.5, name: 'TWO MARMOTS', radius: 1.1, facing: -Math.PI / 2 }
];

// The lamps set in the floor along the walls (and under the sculptures)
type Lamp = { p: Vec3Tuple; i: number; tint: Vec3Tuple };
const COOL: Vec3Tuple = [0.86, 0.95, 1.0];
const WARM: Vec3Tuple = [1.0, 0.86, 0.66];
const LAMPS: Lamp[] = [
    { p: [0, 2.3, -0.6], i: 0.8, tint: WARM },      // over the door
    ...[3, 9, 15, 20].map((z, k): Lamp => ({ p: [k % 2 ? 1.0 : -1.0, 0.15, z], i: 1.0, tint: COOL })),
    ...[0, 1, 2, 3, 4, 5].map((k): Lamp => {
        const a = k / 6 * Math.PI * 2 + 0.5;
        return { p: [Math.sin(a) * 7.6, 0.15, 32 + Math.cos(a) * 8.4], i: 1.5, tint: COOL };
    }),
    { p: [0, 0.1, 30.2], i: 1.3, tint: WARM },      // the Matterhorn's own light
    { p: [-21, 0.15, 43.5], i: 1.4, tint: COOL },
    { p: [-24, 0.15, 48.5], i: 1.0, tint: WARM },
    { p: [23, 0.15, 32], i: 1.4, tint: COOL },
    { p: [27.5, 0.15, 38], i: 1.0, tint: WARM },
    { p: [0.5, 0.15, 56], i: 1.3, tint: COOL },
    { p: [3.5, 0.15, 60], i: 0.9, tint: WARM },
    { p: [-4.5, 0.15, 39], i: 1.0, tint: COOL },
    { p: [12, 0.15, 25.8], i: 1.0, tint: COOL },
    { p: [1.5, 0.15, 47], i: 1.0, tint: COOL }
];

// < 0 in the cave's air, > 0 in the ice (about metres)
function shapeField(x: number, y: number, z: number): number {
    let f = 1e6;                     // (not Infinity: blending with it gives NaN)
    for (const t of TUBES) {
        const dx = t.b[0] - t.a[0], dz = t.b[1] - t.a[1];
        const s = Math.max(0, Math.min(1, ((x - t.a[0]) * dx + (z - t.a[1]) * dz) / (dx * dx + dz * dz)));
        const ex = x - t.a[0] - dx * s, ez = z - t.a[1] - dz * s;
        const ey = (y - TUBE_MIDDLE) / TUBE_TALL;
        f = smin(f, Math.sqrt(ex * ex + ez * ez + ey * ey) - t.r, 1.2);
    }
    for (const r of ROOMS) {
        const qx = (x - r.c[0]) / r.r[0], qy = (y - r.c[1]) / r.r[1], qz = (z - r.c[2]) / r.r[2];
        const smallest = Math.min(r.r[0], r.r[1], r.r[2]);
        f = smin(f, (Math.sqrt(qx * qx + qy * qy + qz * qz) - 1) * smallest, 1.2);
    }
    // the ice isn't smooth: melted and scalloped, bulging here and there
    f += 0.22 * noise(x * 0.55, y * 0.55, z * 0.55) + 0.07 * noise(x * 1.9 + 7, y * 1.9, z * 1.9);
    return f;
}

// ...and the floor: flat (trodden, with grit on it), meeting the walls in
// a rounded hollow (a sharp crease came out as a sawtooth on the grid)
const FLOOR_ROUND = 0.6;
function field(x: number, y: number, z: number): number {
    return -smin(-shapeField(x, y, z), y, FLOOR_ROUND);
}

// ---------- the colours: glacier ice lit by the lamps ----------
function light(x: number, y: number, z: number, nx: number, ny: number, nz: number): Vec3Tuple {
    let r = 0.07, g = 0.09, b = 0.13;                // (the ice glows faintly: light carried through it)
    for (const l of LAMPS) {
        const dx = l.p[0] - x, dy = l.p[1] - y, dz = l.p[2] - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const d = Math.sqrt(d2) || 1;
        const facing = Math.max(0, (dx * nx + dy * ny + dz * nz) / d * 0.65 + 0.35);
        const k = 0.42 * l.i * facing / (1 + d2 / 16);
        r += k * l.tint[0]; g += k * l.tint[1]; b += k * l.tint[2];
    }
    return [r, g, b];
}

function iceColour(x: number, y: number, z: number, nx: number, ny: number, nz: number, sculpture = false): RGB {
    let albedo: Vec3Tuple;
    if (!sculpture && ny > 0.75 && y < 0.25) {
        // the floor: trodden ice and grit, a little uneven in colour
        const v = 0.92 + 0.08 * noise(x * 1.3, 0, z * 1.3);
        albedo = [0.62 * v, 0.7 * v, 0.8 * v];
    } else if (sculpture) {
        const v = 0.5 + 0.5 * noise(x * 3, y * 3, z * 3);
        albedo = [0.68 + 0.12 * v, 0.84 + 0.08 * v, 1.0];
    } else {
        // the walls: blue ice with white, bubbly patches...
        const white = Math.max(0, Math.min(1, 0.5 + 1.4 * noise(x * 0.35 + 11, y * 0.6, z * 0.35)));
        albedo = [0.2 + 0.66 * white, 0.48 + 0.45 * white, 0.82 + 0.16 * white];
        // ...and the glacier's layers: each winter's snow, with a thin line of dust between
        const layer = 0.5 + 0.5 * Math.sin((y + 0.5 * noise(x * 0.12, 3, z * 0.12)) * 2.4);
        const dust = 1 - 0.22 * layer ** 10;
        albedo = [albedo[0] * dust, albedo[1] * dust, albedo[2] * dust * 1.02];
    }
    const l = light(x, y, z, nx, ny, nz);
    if (sculpture) {
        // (a sculpture is lit mostly from one side, high up, so its shape reads)
        const key = Math.max(0, nx * 0.45 + ny * 0.7 + nz * -0.55);
        const k = 0.6 + 0.8 * key;
        l[0] *= k; l[1] *= k; l[2] *= k;
    }
    return [
        Math.min(255, 255 * albedo[0] * l[0]),
        Math.min(255, 255 * albedo[1] * l[1]),
        Math.min(255, 255 * albedo[2] * l[2])
    ];
}

// ---------- the ice surface (one seamless mesh: surfaceNets.ts) ----------
function buildCave(): SurfaceData {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = 0;
    for (const t of TUBES) {
        x0 = Math.min(x0, t.a[0] - t.r, t.b[0] - t.r); x1 = Math.max(x1, t.a[0] + t.r, t.b[0] + t.r);
        z0 = Math.min(z0, t.a[1] - t.r, t.b[1] - t.r); z1 = Math.max(z1, t.a[1] + t.r, t.b[1] + t.r);
        y1 = Math.max(y1, TUBE_MIDDLE + t.r * TUBE_TALL);
    }
    for (const r of ROOMS) {
        x0 = Math.min(x0, r.c[0] - r.r[0]); x1 = Math.max(x1, r.c[0] + r.r[0]);
        z0 = Math.min(z0, r.c[2] - r.r[2]); z1 = Math.max(z1, r.c[2] + r.r[2]);
        y1 = Math.max(y1, r.c[1] + r.r[1]);
    }
    const margin = 1.6;
    return buildSurface(field, [x0 - margin, -0.6, z0 - margin], [x1 + margin, y1 + margin, z1 + margin], CELL,
        (x, y, z, nx, ny, nz) => iceColour(x, y, z, nx, ny, nz));
}

// ---------- the sculptures: carved ice (iceSculptures.ts) ----------

// ---------- the portal outside: a door in the station's wall, a sign ----------
function signTexture(): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024; canvas.height = 300;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
    g.addColorStop(0, '#1d5f9e'); g.addColorStop(1, '#123f6d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(14, 14, canvas.width - 28, 5);
    ctx.fillRect(14, canvas.height - 19, canvas.width - 28, 5);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 104px Arial, Helvetica, sans-serif';
    ctx.fillText('GLACIER PALACE', canvas.width / 2, 112);
    ctx.font = 'bold 50px Arial, Helvetica, sans-serif';
    ctx.fillText('GLETSCHER-PALAST  ·  15 M UNDER THE ICE', canvas.width / 2, 214);
    return canvasTexture(canvas, 'Glacier Palace sign', true);
}

const DOOR: RGB = [92, 62, 38];
const STEEL: RGB = [150, 152, 156];

// ---------- the palace ----------
export class GlacierPalace {
    private readonly ground: ResortGround;
    private survey: Uint16Array | null = null;   // the Matterhorn's heights (matterhorn.bin)
    private readonly portal: { x: number; z: number; outX: number; outZ: number } | null = null;
    private origin = { x: PLATEAU.x, y: 0, z: PLATEAU.z };
    private cave: pc.Entity | null = null;          // (built the first time you go in)
    private lights: pc.Entity[] = [];
    private inside = false;
    private wasOnFoot = true;
    private readonly hint: HTMLDivElement;
    private shown = '';
    private enterPressed = false;
    private fading: { t: number; then: () => void; back: boolean } | null = null;
    private readonly iceMaterial: pc.StandardMaterial;

    constructor(ground: ResortGround, lifts: ResortLifts) {
        this.ground = ground;
        // (swisstopo's survey of the Matterhorn, for its statue: fetched now, used when you first go in)
        fetch(`${import.meta.env.BASE_URL}resorts/${encodeURIComponent(ground.resort.slug)}/matterhorn.bin`)
            .then(r => r.ok ? r.arrayBuffer() : null)
            .then(b => { if (b && b.byteLength === SURVEY_N * SURVEY_N * 2) this.survey = new Uint16Array(b); })
            .catch(() => { /* (then the game's own heights) */ });
        const exit = ground.resort.slug === 'zermatt' ? lifts.topExit(/MATTERHORN GLACIER PARADISE/) : null;
        if (exit) {
            // a door in the station's side wall, a few metres
            // along from where you step out (the way down to the palace is
            // from inside the station, as at the real one)
            const x = exit.x + exit.dirX * exit.beside - exit.rightX * 2.9, z = exit.z + exit.dirZ * exit.beside - exit.rightZ * 2.9;
            this.portal = { x, z, outX: exit.rightX, outZ: exit.rightZ };
            this.buildPortal();
        }
        // the floor: DEPTH under the lowest point of the plateau over the cave
        let lowest = Infinity;
        for (let dz = -6; dz <= 66; dz += 4) for (let dx = -30; dx <= 34; dx += 4) {
            lowest = Math.min(lowest, ground.surfaceHeight(PLATEAU.x + dx, PLATEAU.z + dz));
        }
        this.origin.y = lowest - DEPTH - 5;     // (the hall's roof about 5 m up)

        const ice = new pc.StandardMaterial();
        ice.useLighting = false;
        ice.diffuse = new pc.Color(0, 0, 0);
        ice.emissive = new pc.Color(1, 1, 1);
        ice.emissiveVertexColor = true;
        ice.useFog = false;
        ice.cull = pc.CULLFACE_NONE;
        ice.update();
        this.iceMaterial = ice;

        this.hint = document.createElement('div');
        this.hint.className = 'race-hint property-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.repeat || isMenuOpen()) return;
            if (event.key === 'Enter') this.enterPressed = true;
        });
        if (this.portal) console.log(`ALPINE: the Glacier Palace, its floor ${Math.round(lowest - this.origin.y)} m under the plateau`);
    }

    get isInside(): boolean {
        return this.inside;
    }

    private buildPortal() {
        const p = this.portal!;
        const g = this.ground;
        const fx = p.outX, fz = p.outZ;                 // out of the doorway
        const rx = -fz, rz = fx;                         // across it
        const y = g.surfaceHeight(p.x, p.z);
        const w = (across: number, up: number, out: number): Vec3Tuple => [p.x + rx * across + fx * out, y + up, p.z + rz * across + fz * out];
        const b = new MeshBuilder();
        // the doorway's frame: steel, round a dark recess in the wall
        b.addRoundedBox(w(0, 1.15, 0.02), [1.9, 2.5, 0.12], 0.03, [40, 44, 50]);
        for (const side of [-1, 1]) b.addBeam(w(side * 0.92, 0, 0.12), w(side * 0.92, 2.4, 0.12), 0.06, STEEL, 6);
        b.addBeam(w(-0.95, 2.4, 0.12), w(0.95, 2.4, 0.12), 0.06, STEEL, 6);
        // the door: planks, steel bands, a handle
        const door = (across: number, up: number): Vec3Tuple => w(across, up, 0.14);
        for (let k = 0; k < 6; k++) b.addBeam(door(-0.65 + k * 0.26, 0), door(-0.65 + k * 0.26, 2.3), 0.12, k % 2 ? DOOR : [104, 72, 44], 4);
        for (const up of [0.45, 1.75]) b.addBeam(door(-0.78, up), door(0.78, up), 0.035, STEEL, 6);
        b.addBeam(door(0.5, 1.05), door(0.5, 1.2), 0.025, STEEL, 6);
        const m = new pc.StandardMaterial();
        m.diffuseVertexColor = true;
        m.useMetalness = true;
        m.metalness = 0;
        m.gloss = 0.3;
        m.update();
        const e = new pc.Entity('Glacier Palace portal');
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), m)], castShadows: true, receiveShadows: true });
        app.root.addChild(e);

        // the sign over it
        const sign = new pc.StandardMaterial();
        sign.diffuseMap = signTexture();
        sign.cull = pc.CULLFACE_NONE;
        sign.update();
        const board = new pc.Entity('Glacier Palace sign');
        board.addComponent('render', { type: 'plane', castShadows: true });
        board.render!.meshInstances[0].material = sign;
        const at = w(0, 3.0, 0.08);
        board.setPosition(at[0], at[1], at[2]);
        // (a plane lies flat: stood up, facing out)
        board.setEulerAngles(90, Math.atan2(fx, fz) * 180 / Math.PI, 0);
        board.setLocalScale(2.6, 1, 0.76);
        app.root.addChild(board);
    }

    // ---------- going in and out ----------
    private world(x: number, z: number): { x: number; z: number } {
        return { x: this.origin.x + x, z: this.origin.z + z };
    }

    private local(): { x: number; z: number } {
        return { x: player.x - this.origin.x, z: player.z - this.origin.z };
    }

    private build() {
        const started = performance.now();
        const data = buildCave();
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(new Float32Array(data.positions));
        mesh.setNormals(new Float32Array(data.normals));
        mesh.setColors32(new Uint8Array(data.colors));
        mesh.setIndices(new Uint32Array(data.indices));
        mesh.update();
        // the sculptures, lit by the same lamps
        // (the Matterhorn's statue: the real mountain, seen from Zermatt)
        const origin = this.ground.resort.origin;
        const [sx, sz] = toLocal(origin, 7.6586, 45.9763), [zx, zz] = toLocal(origin, 7.7486, 46.0207);
        const survey = this.survey;
        const mountain = survey
            // swissALTI3D: 301 x 301 heights, 10 m apart, rows southwards, the summit in the middle (metres above 2,000, in quarters)
            ? matterhornRelief((x, z) => {
                const fi = Math.max(0, Math.min(SURVEY_N - 1.001, x / 10 + (SURVEY_N - 1) / 2)), fj = Math.max(0, Math.min(SURVEY_N - 1.001, z / 10 + (SURVEY_N - 1) / 2));
                const i = Math.floor(fi), j = Math.floor(fj), ti = fi - i, tj = fj - j;
                const v = (a: number, b: number) => survey[(j + b) * SURVEY_N + i + a] / 4 + 2000;
                return (v(0, 0) * (1 - ti) + v(1, 0) * ti) * (1 - tj) + (v(0, 1) * (1 - ti) + v(1, 1) * ti) * tj;
            }, { x: 0, z: 0 }, { x: zx - sx, z: zz - sz })
            : matterhornRelief((x, z) => this.ground.landHeight(x, z), { x: sx, z: sz }, { x: zx, z: zz });
        const carved = carveSculptures(SCULPTURES, (x, y, z, nx, ny, nz) => iceColour(x, y, z, nx, ny, nz, true), mountain);
        const sculptures = new pc.Mesh(app.graphicsDevice);
        sculptures.setPositions(new Float32Array(carved.positions));
        sculptures.setNormals(new Float32Array(carved.normals));
        sculptures.setColors32(new Uint8Array(carved.colors));
        sculptures.setIndices(new Uint32Array(carved.indices));
        sculptures.update();
        // the door at the end of the entrance tunnel (the way back up)
        const door = new MeshBuilder();
        for (let k = 0; k < 4; k++) door.addBeam([-0.39 + k * 0.26, 0, -0.95], [-0.39 + k * 0.26, 2.1, -0.95], 0.13, k % 2 ? DOOR : [104, 72, 44], 4);
        for (const up of [0.4, 1.7]) door.addBeam([-0.52, up, -0.88], [0.52, up, -0.88], 0.03, STEEL, 6);
        const d = door.arrays;
        for (let i = 0; i < d.positions.length / 3; i++) {
            const l = light(d.positions[i * 3], d.positions[i * 3 + 1], d.positions[i * 3 + 2], d.normals[i * 3], d.normals[i * 3 + 1], d.normals[i * 3 + 2]);
            for (let c = 0; c < 3; c++) d.colors[i * 4 + c] = Math.min(255, d.colors[i * 4 + c] * l[c] * 0.8);
        }
        const cave = new pc.Entity('Glacier Palace');
        cave.addComponent('render', {
            meshInstances: [
                new pc.MeshInstance(mesh, this.iceMaterial),
                new pc.MeshInstance(sculptures, this.iceMaterial),
                new pc.MeshInstance(door.toMesh(app.graphicsDevice), this.iceMaterial)
            ],
            castShadows: false, receiveShadows: false
        });
        cave.setPosition(this.origin.x, this.origin.y, this.origin.z);
        cave.enabled = false;
        app.root.addChild(cave);
        this.cave = cave;
        // (and real lights, a few, for you: the cave itself is lit already)
        for (const [x, z] of [[0, 10], [0, 30], [-21, 45], [24, 34], [2, 57]]) {
            const l = new pc.Entity('Glacier Palace light');
            l.addComponent('light', { type: 'omni', color: new pc.Color(0.8, 0.9, 1), intensity: 1.2, range: 14, castShadows: false });
            const p = this.world(x, z);
            l.setPosition(p.x, this.origin.y + 2.4, p.z);
            l.enabled = false;
            app.root.addChild(l);
            this.lights.push(l);
        }
        console.log(`ALPINE: Glacier Palace built in ${Math.round(performance.now() - started)} ms (${data.positions.length / 3} points, sculptures ${carved.positions.length / 3})`);
    }

    private goIn() {
        if (!this.cave) this.build();
        this.cave!.enabled = true;
        for (const l of this.lights) l.enabled = true;
        this.wasOnFoot = player.onFoot;
        const start = this.world(0, 1.2);
        Object.assign(player, {
            x: start.x, z: start.z, y: this.origin.y, speed: 0, walkSpeed: 0, airborne: false, verticalVelocity: 0,
            heading: 0, onFoot: true, skinning: false, landedRotation: 0, carvingLean: 0
        });
        stowSkis(true);
        setIndoorWalk((dt, input) => this.walk(dt, input));
        setIndoorView((position, target) => this.view(position, target));
        setSnowfallHidden(true);
        snapCamera();
        this.inside = true;
        showTrick('GLACIER PALACE  ·  15 M UNDER THE ICE', 3);
    }

    private goOut(toPortal: boolean) {
        this.inside = false;
        if (this.cave) this.cave.enabled = false;
        for (const l of this.lights) l.enabled = false;
        setIndoorWalk(null);
        setIndoorView(null);
        setSnowfallHidden(false);
        stowSkis(false);
        this.showHint('');
        if (toPortal && this.portal) {
            const p = this.portal;
            const x = p.x + p.outX * 2.9, z = p.z + p.outZ * 2.9;
            Object.assign(player, {
                x, z, y: this.ground.surfaceHeight(x, z), heading: Math.atan2(p.outX, p.outZ) * 180 / Math.PI,
                speed: 0, walkSpeed: 0, onFoot: this.wasOnFoot
            });
            snapCamera();
        }
    }

    // ---------- moving about inside ----------
    private walkable(x: number, z: number): boolean {
        if (field(x, 1.0, z) > -0.35) return false;
        for (const s of SCULPTURES) if (Math.hypot(x - s.x, z - s.z) < s.radius + 0.3) return false;
        return true;
    }

    private walk(dt: number, input: PlayerInput) {
        const turning = (input.left ? 1 : 0) - (input.right ? 1 : 0);
        player.heading += turning * TURN * dt;
        player.heading = ((player.heading % 360) + 540) % 360 - 180;
        const forward = (input.accelerate ? 1 : 0) - (input.brake ? 0.6 : 0);
        player.walkSpeed += (forward * WALK - player.walkSpeed) * Math.min(1, dt * 7);
        const h = player.heading * Math.PI / 180;
        const here = this.local();
        const mx = Math.sin(h) * player.walkSpeed * dt, mz = Math.cos(h) * player.walkSpeed * dt;
        // (along the wall if straight on is ice)
        let to = { x: here.x + mx, z: here.z + mz };
        if (!this.walkable(to.x, to.z)) {
            if (this.walkable(here.x + mx, here.z)) to = { x: here.x + mx, z: here.z };
            else if (this.walkable(here.x, here.z + mz)) to = { x: here.x, z: here.z + mz };
            else to = here;
        }
        const p = this.world(to.x, to.z);
        player.x = p.x; player.z = p.z; player.y = this.origin.y;
        player.groundVerticalSpeed = 0;
        player.speed = Math.abs(player.walkSpeed);
        player.walkCycle += player.walkSpeed * dt / 1.35;
    }

    // The camera: behind you, but never through the ice
    private view(position: pc.Vec3, target: pc.Vec3): boolean {
        if (!this.inside) return false;
        const h = player.heading * Math.PI / 180;
        const fx = Math.sin(h), fz = Math.cos(h);
        const me = this.local();
        let back = 0.3;
        while (back < 2.3 && field(me.x - fx * (back + 0.1), EYE, me.z - fz * (back + 0.1)) < -0.25) back += 0.1;
        const p = this.world(me.x - fx * back, me.z - fz * back);
        position.set(p.x, this.origin.y + EYE, p.z);
        target.set(player.x + fx * 1.8, this.origin.y + 1.15, player.z + fz * 1.8);
        return true;
    }

    // ---------- each frame ----------
    update(dt: number, busy: boolean) {
        const pressed = this.enterPressed;
        this.enterPressed = false;
        if (this.fading) {
            const f = this.fading;
            f.t += dt;
            if (!f.back) {
                setFade(Math.min(1, f.t / FADE));
                if (f.t >= FADE) { f.then(); f.back = true; f.t = 0; }
            } else {
                setFade(Math.max(0, 1 - f.t / FADE));
                if (f.t >= FADE) { setFade(0); this.fading = null; }
            }
            return;
        }

        if (this.inside) {
            const me = this.local();
            // taken somewhere else (a restart, a taxi, the map): tidy up
            if (Math.abs(me.x) > 60 || me.z < -20 || me.z > 90 || Math.abs(player.y - this.origin.y) > 3) {
                this.goOut(false);
                return;
            }
            // (the same light at any hour: the camera's exposure follows the
            // daylight outside, and would brighten the cave at night)
            const brightness = 0.72 / Math.max(0.2, app.scene.exposure);
            if (Math.abs(brightness - this.iceMaterial.emissiveIntensity) > 0.01) {
                this.iceMaterial.emissiveIntensity = brightness;
                this.iceMaterial.update();
            }
            const atDoor = me.z < 2.8 && Math.abs(me.x) < 1.5;
            const near = SCULPTURES.find(s => Math.hypot(me.x - s.x, me.z - s.z) < s.radius + 2.2);
            this.showHint(atDoor ? 'ENTER: BACK UP TO THE STATION'
                : near ? `ICE SCULPTURE: ${near.name}`
                : 'GLACIER PALACE  ·  ALWAYS BELOW FREEZING');
            if (pressed && atDoor) this.fading = { t: 0, then: () => this.goOut(true), back: false };
            return;
        }

        // outside: by the portal?
        const p = this.portal;
        if (!p || busy || player.riding || player.airborne || player.gliding || player.wingsuit || player.sledding
            || player.indoors || player.climbing || player.crashTimer > 0 || player.speed > 3
            || Math.hypot(player.x - p.x, player.z - p.z) > PORTAL_REACH) {
            this.showHint('');
            return;
        }
        this.showHint('ENTER: THE GLACIER PALACE (15 M UNDER THE ICE)');
        if (pressed) this.fading = { t: 0, then: () => this.goIn(), back: false };
    }

    private showHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }
}
