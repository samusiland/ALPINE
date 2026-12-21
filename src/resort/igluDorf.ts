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
import { setClock, clockMinutes } from '../dayClock';
import { spend, formatChf } from '../career';
import { setSnowfallHidden } from '../effects/snowfall';
import { addObstacle } from '../world/obstacles';
import { buildSurface, noise, smin, type SurfaceData } from './surfaceNets.ts';
import type { ResortGround } from './resortGround.ts';
import type { SledRuns } from './sledRuns.ts';

// --------------------------------------------------
// THE IGLU-DORF
// Zermatt's real igloo village on the Gornergrat, between Rotenboden and
// Riffelberg at about 2,727 m (a ten-minute walk from Rotenboden, beside
// the sled run). Built of snow every winter: domes joined by tunnels, an
// ice bar, walls carved with art, igloos to sleep in on sheepskins, and
// a hot tub outside. Lanterns light the way in at dusk.
//
// ENTER at the door to go in (or out). Inside: W/S walk, A/D turn; E at
// the ice bar for a hot punch, E by a bed to spend the night (you wake at
// 8:00). The domes are one seamless shell of snow (surfaceNets.ts): its
// inside lit by candles, its outside by the sun.
// --------------------------------------------------

const RUN_ALONG = [470, 650];        // metres down the sled run where it can stand (about 2,700-2,740 m)
const TRACK_DISTANCE = [24, 42];     // ...this far from the track
const SHELL = 0.6;                   // m of snow in the walls
const SKIRT = 4;                     // m the snow goes down under the floor (into the slope)
const CELL = 0.25;
const WALK = 1.3;
const TURN = 120;
const FADE = 0.35;
const EYE = 1.6;
const DOOR_REACH = 3.5;
const PUNCH = 8;                     // CHF at the ice bar
const NIGHT = 190;                   // CHF for a night in an igloo

// ---------- the shape (local metres: x across, z away from the door, y up from the floor) ----------
type Dome = { c: [number, number]; r: number; h: number };
const DOMES: Dome[] = [
    { c: [0, 0], r: 4.3, h: 3.5 },           // the bar
    { c: [8.6, 2.6], r: 3.4, h: 2.9 },       // the lounge
    { c: [-7.6, 4.0], r: 3.2, h: 2.8 },      // a sleeping igloo
    { c: [2.2, 9.4], r: 3.0, h: 2.7 }        // another
];
type Tunnel = { a: [number, number]; b: [number, number] };
const TUNNELS: Tunnel[] = [
    { a: [0, -3.4], b: [0, -8.6] },           // the way in
    { a: [3.4, 1.0], b: [6.0, 2.0] },
    { a: [-3.3, 1.5], b: [-5.2, 3.0] },
    { a: [0.9, 3.8], b: [1.7, 7.0] }
];
const TUNNEL_R = 1.1, TUNNEL_MIDDLE = 0.95, TUNNEL_TALL = 1.15;
const DOOR_Z = -10.1;                // the door, in the shell at the end of the way in

// The air inside (< 0), before the floor
function domeField(x: number, y: number, z: number): number {
    let f = 1e6;
    for (const d of DOMES) {
        const qx = (x - d.c[0]) / d.r, qy = y / d.h, qz = (z - d.c[1]) / d.r;
        f = smin(f, (Math.sqrt(qx * qx + qy * qy + qz * qz) - 1) * Math.min(d.r, d.h), 0.8);
    }
    for (const t of TUNNELS) {
        const dx = t.b[0] - t.a[0], dz = t.b[1] - t.a[1];
        const s = Math.max(0, Math.min(1, ((x - t.a[0]) * dx + (z - t.a[1]) * dz) / (dx * dx + dz * dz)));
        const ex = x - t.a[0] - dx * s, ez = z - t.a[1] - dz * s, ey = (y - TUNNEL_MIDDLE) / TUNNEL_TALL;
        f = smin(f, Math.sqrt(ex * ex + ez * ez + ey * ey) - TUNNEL_R, 0.8);
    }
    // the relief carved into the bar's back wall: the Matterhorn
    f -= carving(x, y, z);
    // (cut by hand: not perfectly smooth)
    return f + 0.045 * noise(x * 1.7, y * 1.7, z * 1.7);
}

// How deep the art is carved here (m): the Matterhorn's outline, on the
// bar's back wall (the far side from the door)
function carving(x: number, y: number, z: number): number {
    if (z < 2.4 || Math.abs(x) > 2.2 || y < 0.6 || y > 3.0) return 0;
    const u = x + 0.15, v = y - 0.75;
    // the peak leans east with its hook; a shoulder on the left (Hörnli ridge)
    const top = 2.05 - Math.abs(u - 0.25) * (u > 0.25 ? 1.9 : 1.25) + (u < -0.4 ? 0.25 * Math.max(0, 1 - Math.abs(u + 0.9) * 1.6) : 0);
    const inside = top - v;
    if (inside < 0) return 0;
    // a carved outline (a groove along the edge) and a shallow panel within
    return inside < 0.09 ? 0.1 : 0.035;
}

// < 0 in the air (inside, and all round outside), > 0 in the snow
function field(x: number, y: number, z: number): number {
    const dome = domeField(x, y, z);
    const air = -smin(-dome, y, 0.3);                                  // (the inside, over a flat floor)
    // the outside of the shell, and the snow under the floor down into the slope
    const outer = Math.min(SHELL - domeField(x, Math.max(0, y), z), y + SKIRT);
    let f = Math.min(air, outer);
    // the doorway through the shell at the end of the way in
    const door = Math.max(Math.abs(x) - 0.62, Math.max(-y, y - 1.95), Math.max(DOOR_Z - 0.7 - z, z - DOOR_Z - 1.6));
    f = Math.min(f, door);
    return f;
}

// ---------- inside: snow by candlelight ----------
type Lamp = { p: Vec3Tuple; i: number; tint: Vec3Tuple };
const CANDLE: Vec3Tuple = [1.0, 0.82, 0.62];
const ICE_GLOW: Vec3Tuple = [0.55, 0.8, 1.0];
const LAMPS: Lamp[] = [
    { p: [0, 0.6, 2.2], i: 1.6, tint: ICE_GLOW },        // inside the ice bar
    { p: [-2.6, 1.1, -1.5], i: 1.0, tint: CANDLE },
    { p: [2.6, 1.1, -1.5], i: 1.0, tint: CANDLE },
    { p: [0, 1.0, -6.5], i: 0.7, tint: CANDLE },
    { p: [8.6, 1.0, 4.8], i: 1.2, tint: CANDLE },
    { p: [10.4, 1.0, 1.0], i: 0.9, tint: CANDLE },
    { p: [-7.6, 1.0, 6.2], i: 1.1, tint: CANDLE },
    { p: [2.2, 1.0, 11.2], i: 1.1, tint: CANDLE },
    { p: [0, 2.6, 0], i: 0.6, tint: CANDLE }
];

function light(x: number, y: number, z: number, nx: number, ny: number, nz: number): Vec3Tuple {
    // (snow glows: light soaks through the walls, cool and blue)
    let r = 0.11, g = 0.145, b = 0.21;
    for (const l of LAMPS) {
        const dx = l.p[0] - x, dy = l.p[1] - y, dz = l.p[2] - z;
        const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2) || 1;
        const k = 0.3 * l.i * Math.max(0, (dx * nx + dy * ny + dz * nz) / d * 0.7 + 0.3) / (1 + d2 / 9);
        r += k * l.tint[0]; g += k * l.tint[1]; b += k * l.tint[2];
    }
    return [r, g, b];
}

function lit(c: RGB, x: number, y: number, z: number, nx: number, ny: number, nz: number, glow = 0): RGB {
    const l = light(x, y, z, nx, ny, nz);
    return [Math.min(255, c[0] * (l[0] + glow)), Math.min(255, c[1] * (l[1] + glow)), Math.min(255, c[2] * (l[2] + glow))];
}

function snowInside(x: number, y: number, z: number, nx: number, ny: number, nz: number): RGB {
    const v = 0.94 + 0.06 * noise(x * 3.1, y * 3.1, z * 3.1);
    const floor = ny > 0.8 && y < 0.15;
    const c: RGB = floor ? [222 * v, 222 * v, 226 * v] : [246 * v, 247 * v, 250 * v];
    return lit(c, x, y, z, nx, ny, nz);
}

// ---------- the furniture (snow, ice, sheepskins, candles) ----------
const ICE: RGB = [150, 205, 245];
const SNOW: RGB = [240, 241, 244];
const FLEECE: RGB = [236, 226, 206];
const BAG: RGB = [150, 36, 34];
const WAX: RGB = [240, 232, 210];
const FLAME: RGB = [255, 200, 110];

interface Solid { x: number; z: number; r: number }

function buildFurniture(m: MeshBuilder, glowing: MeshBuilder): Solid[] {
    const solids: Solid[] = [];
    // The ice bar: a long block of clear ice, lit from inside, with a top
    m.addRoundedBox([0, 0.55, 2.3], [2.8, 1.1, 0.6], 0.05, ICE);
    m.addRoundedBox([0, 1.13, 2.25], [3.0, 0.07, 0.78], 0.02, [200, 230, 250]);
    for (let k = 0; k < 6; k++) solids.push({ x: -1.25 + k * 0.5, z: 2.3, r: 0.45 });
    // stools of ice with sheepskins
    for (const x of [-1.0, 0, 1.0]) {
        m.addCylinder(x, 0, 1.45, 0.2, 0.55, 10, ICE);
        m.addEllipsoid([x, 0.58, 1.45], [0.27, 0.06, 0.27], { sides: 10, stacks: 4, color: FLEECE });
    }
    // candles along the bar and in niches by the door
    const candle = (x: number, y: number, z: number) => {
        m.addCylinder(x, y, z, 0.035, 0.14, 8, WAX);
        glowing.addEllipsoid([x, y + 0.18, z], [0.018, 0.04, 0.018], { sides: 6, stacks: 4, color: FLAME });
    };
    for (const x of [-1.1, 0.2, 1.2]) candle(x, 1.165, 2.2);
    candle(-2.7, 0.95, -1.6); candle(2.7, 0.95, -1.6);
    for (const [x, z] of [[-2.7, -1.6], [2.7, -1.6]]) m.addRoundedBox([x, 0.47, z], [0.4, 0.94, 0.4], 0.05, SNOW);

    // The lounge: snow benches round the wall under sheepskins, a low ice table
    {
        const [cx, cz] = DOMES[1].c;
        for (let k = 0; k < 5; k++) {
            const a = Math.PI * (0.15 + k * 0.32);
            const bx = cx + Math.cos(a) * 2.45, bz = cz + Math.sin(a) * 2.45;
            m.addRoundedBox([bx, 0.22, bz], [0.95, 0.44, 0.95], 0.12, SNOW);
            m.addEllipsoid([bx, 0.47, bz], [0.42, 0.05, 0.42], { sides: 10, stacks: 4, color: FLEECE });
            solids.push({ x: bx, z: bz, r: 0.6 });
        }
        m.addCylinder(cx, 0, cz + 0.5, 0.45, 0.45, 14, ICE);
        candle(cx, 0.45, cz + 0.5);
        solids.push({ x: cx, z: cz + 0.5, r: 0.55 });
    }

    // The sleeping igloos: a bed of snow, sheepskins, expedition sleeping bags
    for (const d of [DOMES[2], DOMES[3]]) {
        const [cx, cz] = d.c;
        const bz = cz + 0.9;
        m.addRoundedBox([cx, 0.25, bz], [2.1, 0.5, 1.5], 0.08, SNOW);
        m.addRoundedBox([cx, 0.53, bz], [2.0, 0.07, 1.4], 0.03, FLEECE);
        for (const s of [-0.45, 0.45]) {
            m.addRoundedBox([cx + s, 0.65, bz + 0.1], [0.7, 0.18, 1.15], 0.08, BAG);
            m.addEllipsoid([cx + s, 0.66, bz - 0.55], [0.22, 0.1, 0.15], { sides: 8, stacks: 4, color: [230, 230, 232] });
        }
        candle(cx + 1.25, 0.0, bz + 0.6);
        solids.push({ x: cx - 0.55, z: bz, r: 0.75 }, { x: cx + 0.55, z: bz, r: 0.75 });
    }
    return solids;
}

// ---------- outside ----------
const WOOD: RGB = [110, 76, 46];
const WOOD_DARK: RGB = [82, 56, 34];
const IRON: RGB = [40, 40, 42];

function signTexture(): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 1024; canvas.height = 340;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#6b4a2c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let k = 0; k < 6; k++) {              // (the planks)
        ctx.fillStyle = k % 2 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.04)';
        ctx.fillRect(0, k * 57, canvas.width, 57);
    }
    ctx.fillStyle = '#f4efe6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 136px Georgia, "Times New Roman", serif';
    ctx.fillText('IGLU-DORF', canvas.width / 2, 128);
    ctx.font = 'bold 52px Arial, Helvetica, sans-serif';
    ctx.fillText('ZERMATT  ·  2,727 M', canvas.width / 2, 250);
    return canvasTexture(canvas, 'Iglu-Dorf sign', true);
}

export class IgluDorf {
    private readonly ground: ResortGround;
    private placed = false;
    private origin = { x: 0, y: 0, z: 0 };
    private fx = 0; private fz = 1;          // local +z in the world (away from the door)
    private rx = 1; private rz = 0;          // local +x
    private inside = false;
    private wasOnFoot = true;
    private solids: Solid[] = [];
    private readonly insideMaterial: pc.StandardMaterial;
    private readonly lanterns: pc.StandardMaterial;
    private lights: pc.Entity[] = [];
    private readonly hint: HTMLDivElement;
    private shown = '';
    private keys = { enter: false, e: false };
    private fading: { t: number; then: () => void; back: boolean } | null = null;

    constructor(ground: ResortGround, sledRuns: SledRuns) {
        this.ground = ground;
        const m = new pc.StandardMaterial();
        m.useLighting = false;
        m.diffuse = new pc.Color(0, 0, 0);
        m.emissive = new pc.Color(1, 1, 1);
        m.emissiveVertexColor = true;
        m.useFog = false;
        m.cull = pc.CULLFACE_NONE;
        m.update();
        this.insideMaterial = m;
        const glow = new pc.StandardMaterial();
        glow.diffuse = new pc.Color(0.2, 0.15, 0.1);
        glow.emissive = new pc.Color(1, 0.72, 0.4);
        glow.emissiveIntensity = 2.2;
        glow.update();
        this.lanterns = glow;

        this.hint = document.createElement('div');
        this.hint.className = 'race-hint property-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.repeat || isMenuOpen()) return;
            const k = event.key.toLowerCase();
            if (k === 'enter') this.keys.enter = true;
            else if (k === 'e') this.keys.e = true;
        });

        const run = ground.resort.slug === 'zermatt' ? sledRuns.runs[0] : undefined;
        if (!run) return;
        if (!this.choosePlace(sledRuns, run)) return;
        this.build();
        this.placed = true;
    }

    get isInside(): boolean {
        return this.inside;
    }

    // The flattest open spot near the run at the right height: no piste,
    // no rock, no other run within reach
    private choosePlace(sledRuns: SledRuns, run: SledRuns['runs'][number]): boolean {
        const g = this.ground;
        let best: { x: number; z: number; score: number; tx: number; tz: number } | null = null;
        for (let s = RUN_ALONG[0]; s <= RUN_ALONG[1]; s += 10) {
            for (const side of [-1, 1]) {
                for (let d = TRACK_DISTANCE[0]; d <= TRACK_DISTANCE[1]; d += 6) {
                    const p = sledRuns.beside(run.line, run.along, s, side * d);
                    let low = Infinity, high = -Infinity, clear = true;
                    for (let a = 0; a < 8 && clear; a++) {
                        for (const r of [0, 6, 12]) {
                            const x = p.x + Math.cos(a / 8 * Math.PI * 2) * r, z = p.z + Math.sin(a / 8 * Math.PI * 2) * r;
                            const h = g.surfaceHeight(x, z);
                            low = Math.min(low, h); high = Math.max(high, h);
                            if (g.pisteHit(x, z) || g.rockAt(x, z) > 0.2) { clear = false; break; }
                        }
                    }
                    if (!clear) continue;
                    // (flat, and as near 2,727 m as can be)
                    const score = (high - low) + Math.abs(g.surfaceHeight(p.x, p.z) - 2727) * 0.05;
                    if (!best || score < best.score) best = { x: p.x, z: p.z, score, tx: p.onX, tz: p.onZ };
                }
            }
        }
        if (!best) return false;
        // the door faces the track
        const fx = best.x - best.tx, fz = best.z - best.tz, l = Math.hypot(fx, fz) || 1;
        this.fx = fx / l; this.fz = fz / l;
        // (local +x: a turn of the local frame, not a mirror)
        this.rx = this.fz; this.rz = -this.fx;
        // the floor: as high as the ground under it gets
        let top = -Infinity;
        for (const d of DOMES) for (let a = 0; a < 12; a++) for (const r of [0, d.r * 0.6, d.r]) {
            const p = this.toWorld(d.c[0] + Math.cos(a / 12 * Math.PI * 2) * r, d.c[1] + Math.sin(a / 12 * Math.PI * 2) * r, 0, best.x, best.z);
            top = Math.max(top, g.surfaceHeight(p.x, p.z));
        }
        this.origin = { x: best.x, y: top + 0.05, z: best.z };
        console.log(`ALPINE: the Iglu-Dorf at ${Math.round(this.origin.y)} m, ${Math.round(best.score * 10) / 10} m uneven`);
        return true;
    }

    private toWorld(lx: number, lz: number, ly = 0, ox = this.origin.x, oz = this.origin.z): { x: number; y: number; z: number } {
        return { x: ox + this.rx * lx + this.fx * lz, y: this.origin.y + ly, z: oz + this.rz * lx + this.fz * lz };
    }

    private toLocal(x: number, z: number): { x: number; z: number } {
        const dx = x - this.origin.x, dz = z - this.origin.z;
        return { x: dx * this.rx + dz * this.rz, z: dx * this.fx + dz * this.fz };
    }

    // A mesh made in local metres, moved into place
    private place(data: { positions: number[]; normals: number[] }) {
        const p = data.positions, n = data.normals;
        for (let i = 0; i < p.length; i += 3) {
            const w = this.toWorld(p[i], p[i + 2], p[i + 1]);
            p[i] = w.x; p[i + 1] = w.y; p[i + 2] = w.z;
            const nx = n[i], nz = n[i + 2];
            n[i] = this.rx * nx + this.fx * nz; n[i + 2] = this.rz * nx + this.fz * nz;
        }
    }

    private mesh(data: SurfaceData, indices: number[]): pc.Mesh {
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(new Float32Array(data.positions));
        mesh.setNormals(new Float32Array(data.normals));
        mesh.setColors32(new Uint8Array(data.colors));
        mesh.setIndices(new Uint32Array(indices));
        mesh.update();
        return mesh;
    }

    private build() {
        const started = performance.now();
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = 0;
        for (const d of DOMES) {
            x0 = Math.min(x0, d.c[0] - d.r); x1 = Math.max(x1, d.c[0] + d.r);
            z0 = Math.min(z0, d.c[1] - d.r); z1 = Math.max(z1, d.c[1] + d.r);
            y1 = Math.max(y1, d.h);
        }
        z0 = Math.min(z0, DOOR_Z - 0.5);
        const m = SHELL + 0.8;
        // the snow: its inside (by candlelight) and outside (by daylight) told
        // apart by which surface of the shell each point is on
        const insideAt = (x: number, y: number, z: number) => {
            const dome = domeField(x, y, z);
            return Math.abs(dome) < Math.abs(SHELL - dome) && y > -0.2;
        };
        const data = buildSurface(field, [x0 - m, -SKIRT - 0.4, z0 - m], [x1 + m, y1 + m, z1 + m], CELL, (x, y, z, nx, ny, nz) => {
            if (insideAt(x, y, z)) return snowInside(x, y, z, nx, ny, nz);
            const v = 236 + 10 * noise(x * 2, y * 2, z * 2);
            return [v, v + 3, v + 8];
        });
        const inner: number[] = [], outer: number[] = [];
        const P = data.positions;
        for (let t = 0; t < data.indices.length; t += 3) {
            const a = data.indices[t];
            (insideAt(P[a * 3], P[a * 3 + 1], P[a * 3 + 2]) ? inner : outer).push(data.indices[t], data.indices[t + 1], data.indices[t + 2]);
        }
        this.place(data);
        const outsideMaterial = new pc.StandardMaterial();
        outsideMaterial.diffuseVertexColor = true;
        outsideMaterial.useMetalness = true;
        outsideMaterial.metalness = 0;
        outsideMaterial.gloss = 0.35;
        outsideMaterial.update();
        const shell = new pc.Entity('Iglu-Dorf');
        shell.addComponent('render', { meshInstances: [new pc.MeshInstance(this.mesh(data, outer), outsideMaterial)], castShadows: true, receiveShadows: true });
        app.root.addChild(shell);
        const inMesh = new pc.Entity('Iglu-Dorf inside');
        inMesh.addComponent('render', { meshInstances: [new pc.MeshInstance(this.mesh(data, inner), this.insideMaterial)], castShadows: false, receiveShadows: false });
        app.root.addChild(inMesh);

        // the furniture, lit by the same candles
        const furniture = new MeshBuilder(), flames = new MeshBuilder();
        this.solids = buildFurniture(furniture, flames);
        const f = furniture.arrays;
        for (let i = 0; i < f.positions.length / 3; i++) {
            const isIce = f.colors[i * 4 + 2] - f.colors[i * 4] > 60;
            const c = lit([f.colors[i * 4], f.colors[i * 4 + 1], f.colors[i * 4 + 2]], f.positions[i * 3], f.positions[i * 3 + 1], f.positions[i * 3 + 2],
                f.normals[i * 3], f.normals[i * 3 + 1], f.normals[i * 3 + 2], isIce ? 0.35 : 0);
            f.colors[i * 4] = c[0]; f.colors[i * 4 + 1] = c[1]; f.colors[i * 4 + 2] = c[2];
        }
        this.place(f);
        this.place(flames.arrays);
        const things = new pc.Entity('Iglu-Dorf furniture');
        things.addComponent('render', {
            meshInstances: [new pc.MeshInstance(furniture.toMesh(app.graphicsDevice), this.insideMaterial), new pc.MeshInstance(flames.toMesh(app.graphicsDevice), this.lanterns)],
            castShadows: false, receiveShadows: false
        });
        app.root.addChild(things);
        this.buildOutside();

        // (you can't walk through the domes)
        for (const d of DOMES) {
            const w = this.toWorld(d.c[0], d.c[1]);
            addObstacle(w.x, w.z, d.r + SHELL - 0.3, 'THE IGLOO');
        }
        for (const z of [-4.5, -6.5, -8.5]) {
            const w = this.toWorld(0, z);
            addObstacle(w.x, w.z, TUNNEL_R + SHELL, 'THE IGLOO');
        }
        // (and a warm light or two for you, inside)
        for (const [x, z] of [[0, 0], [8.6, 2.6], [-7.6, 4.0], [2.2, 9.4]]) {
            const l = new pc.Entity('Iglu-Dorf light');
            l.addComponent('light', { type: 'omni', color: new pc.Color(1, 0.8, 0.6), intensity: 0.9, range: 6, castShadows: false });
            const w = this.toWorld(x, z, 2);
            l.setPosition(w.x, w.y, w.z);
            l.enabled = false;
            app.root.addChild(l);
            this.lights.push(l);
        }
        console.log(`ALPINE: Iglu-Dorf built in ${Math.round(performance.now() - started)} ms`);
    }

    // The door, the sign, lanterns along the path from the sled run, the hot tub
    private buildOutside() {
        const g = this.ground;
        const b = new MeshBuilder(), lamps = new MeshBuilder();
        const at = (lx: number, lz: number, up: number): Vec3Tuple => {
            const w = this.toWorld(lx, lz, up);
            return [w.x, w.y, w.z];
        };
        // the door: planks in a frame, at the end of the way in
        for (let k = 0; k < 5; k++) b.addBeam(at(-0.5 + k * 0.25, DOOR_Z, 0), at(-0.5 + k * 0.25, DOOR_Z, 1.9), 0.12, k % 2 ? WOOD : WOOD_DARK, 4);
        for (const side of [-1, 1]) b.addBeam(at(side * 0.66, DOOR_Z - 0.12, -0.2), at(side * 0.66, DOOR_Z - 0.12, 2.05), 0.08, WOOD_DARK, 4);
        b.addBeam(at(-0.75, DOOR_Z - 0.12, 2.02), at(0.75, DOOR_Z - 0.12, 2.02), 0.08, WOOD_DARK, 4);
        b.addBeam(at(0.32, DOOR_Z - 0.09, 0.95), at(0.32, DOOR_Z - 0.09, 1.1), 0.02, IRON, 6);
        // the path's lanterns: posts with a glowing lamp, out towards the track
        for (let k = 0; k < 4; k++) {
            for (const side of [-1, 1]) {
                const lx = side * 1.6, lz = DOOR_Z - 2.5 - k * 4.5;
                const w = this.toWorld(lx, lz);
                const y = g.surfaceHeight(w.x, w.z);
                b.addBeam([w.x, y - 0.3, w.z], [w.x, y + 1.25, w.z], 0.05, WOOD_DARK, 6);
                b.addRoundedBox([w.x, y + 1.33, w.z], [0.22, 0.04, 0.22], 0.01, IRON);
                b.addRoundedBox([w.x, y + 1.55, w.z], [0.24, 0.05, 0.24], 0.01, IRON);
                lamps.addRoundedBox([w.x, y + 1.44, w.z], [0.16, 0.18, 0.16], 0.02, [255, 220, 160]);
            }
        }
        // the sign, on two posts beside the path
        const sw = this.toWorld(-2.6, DOOR_Z - 2.0);
        const sy = g.surfaceHeight(sw.x, sw.z);
        for (const s of [-0.75, 0.75]) b.addBeam([sw.x + this.rx * s, sy - 0.3, sw.z + this.rz * s], [sw.x + this.rx * s, sy + 2.0, sw.z + this.rz * s], 0.05, WOOD_DARK, 6);
        // the hot tub: a round wooden tub of staves, steaming water
        const tub = this.toWorld(6.2, -5.5);
        const ty = g.surfaceHeight(tub.x, tub.z);
        for (let k = 0; k < 28; k++) {
            const a = k / 28 * Math.PI * 2;
            const px = tub.x + Math.cos(a) * 1.15, pz = tub.z + Math.sin(a) * 1.15;
            b.addBeam([px, ty - 0.2, pz], [px, ty + 0.95, pz], 0.075, k % 2 ? WOOD : WOOD_DARK, 4);
        }
        for (const up of [0.15, 0.75]) {
            const ring: Vec3Tuple[] = [];
            for (let k = 0; k <= 24; k++) { const a = k / 24 * Math.PI * 2; ring.push([tub.x + Math.cos(a) * 1.21, ty + up, tub.z + Math.sin(a) * 1.21]); }
            b.addTube(ring, 0.025, 5, IRON);
        }
        addObstacle(tub.x, tub.z, 1.25, 'THE HOT TUB');
        const wood = new pc.StandardMaterial();
        wood.diffuseVertexColor = true;
        wood.useMetalness = true;
        wood.metalness = 0;
        wood.gloss = 0.3;
        wood.update();
        const water = new pc.StandardMaterial();
        water.diffuse = new pc.Color(0.06, 0.16, 0.18);
        water.useMetalness = true;
        water.metalness = 0;
        water.gloss = 0.92;
        water.update();
        const w = new MeshBuilder();
        w.addCylinder(tub.x, ty + 0.78, tub.z, 1.1, 0.02, 24, [255, 255, 255]);
        const e = new pc.Entity('Iglu-Dorf outside');
        e.addComponent('render', {
            meshInstances: [
                new pc.MeshInstance(b.toMesh(app.graphicsDevice), wood),
                new pc.MeshInstance(lamps.toMesh(app.graphicsDevice), this.lanterns),
                new pc.MeshInstance(w.toMesh(app.graphicsDevice), water)
            ], castShadows: true, receiveShadows: true
        });
        app.root.addChild(e);

        const sign = new pc.StandardMaterial();
        sign.diffuseMap = signTexture();
        sign.cull = pc.CULLFACE_NONE;
        sign.update();
        const board = new pc.Entity('Iglu-Dorf sign');
        board.addComponent('render', { type: 'plane', castShadows: true });
        board.render!.meshInstances[0].material = sign;
        board.setPosition(sw.x, sy + 1.6, sw.z);
        // (a plane lies flat: stood up, facing the way in from the track)
        board.setEulerAngles(90, Math.atan2(-this.fx, -this.fz) * 180 / Math.PI, 0);
        board.setLocalScale(1.7, 1, 0.56);
        app.root.addChild(board);
    }

    // ---------- in and out ----------
    private goIn() {
        this.wasOnFoot = player.onFoot;
        const start = this.toWorld(0, DOOR_Z + 1.8);
        Object.assign(player, {
            x: start.x, z: start.z, y: this.origin.y, speed: 0, walkSpeed: 0, airborne: false, verticalVelocity: 0,
            heading: Math.atan2(this.fx, this.fz) * 180 / Math.PI, onFoot: true, skinning: false, landedRotation: 0, carvingLean: 0
        });
        stowSkis(true);
        setIndoorWalk((dt, input) => this.walk(dt, input));
        setIndoorView((position, target) => this.view(position, target));
        setSnowfallHidden(true);
        for (const l of this.lights) l.enabled = true;
        snapCamera();
        this.inside = true;
        showTrick('IGLU-DORF  ·  BUILT OF SNOW, EVERY WINTER', 2.5);
    }

    private goOut(toDoor: boolean) {
        this.inside = false;
        setIndoorWalk(null);
        setIndoorView(null);
        setSnowfallHidden(false);
        stowSkis(false);
        for (const l of this.lights) l.enabled = false;
        this.showHint('');
        if (toDoor) {
            const out = this.toWorld(0, DOOR_Z - 2.2);
            Object.assign(player, {
                x: out.x, z: out.z, y: this.ground.surfaceHeight(out.x, out.z), heading: Math.atan2(-this.fx, -this.fz) * 180 / Math.PI,
                speed: 0, walkSpeed: 0, onFoot: this.wasOnFoot
            });
            snapCamera();
        }
    }

    private walkable(x: number, z: number): boolean {
        if (field(x, 1.0, z) > -0.3 || z < DOOR_Z + 1.4) return false;
        for (const s of this.solids) if (Math.hypot(x - s.x, z - s.z) < s.r + 0.25) return false;
        return true;
    }

    private walk(dt: number, input: PlayerInput) {
        const turning = (input.left ? 1 : 0) - (input.right ? 1 : 0);
        player.heading += turning * TURN * dt;
        player.heading = ((player.heading % 360) + 540) % 360 - 180;
        const forward = (input.accelerate ? 1 : 0) - (input.brake ? 0.6 : 0);
        player.walkSpeed += (forward * WALK - player.walkSpeed) * Math.min(1, dt * 7);
        const h = player.heading * Math.PI / 180;
        const here = this.toLocal(player.x, player.z);
        const to = this.toLocal(player.x + Math.sin(h) * player.walkSpeed * dt, player.z + Math.cos(h) * player.walkSpeed * dt);
        let next = to;
        if (!this.walkable(to.x, to.z)) {
            if (this.walkable(to.x, here.z)) next = { x: to.x, z: here.z };
            else if (this.walkable(here.x, to.z)) next = { x: here.x, z: to.z };
            else next = here;
        }
        const w = this.toWorld(next.x, next.z);
        player.x = w.x; player.z = w.z; player.y = this.origin.y;
        player.groundVerticalSpeed = 0;
        player.speed = Math.abs(player.walkSpeed);
        player.walkCycle += player.walkSpeed * dt / 1.35;
    }

    // The camera: behind you, inside the snow
    private view(position: pc.Vec3, target: pc.Vec3): boolean {
        if (!this.inside) return false;
        const h = player.heading * Math.PI / 180;
        const dx = Math.sin(h), dz = Math.cos(h);
        let back = 0.3;
        while (back < 1.9) {
            const p = this.toLocal(player.x - dx * (back + 0.1), player.z - dz * (back + 0.1));
            if (field(p.x, EYE, p.z) > -0.4) break;
            back += 0.1;
        }
        position.set(player.x - dx * back, this.origin.y + EYE, player.z - dz * back);
        target.set(player.x + dx * 1.6, this.origin.y + 1.05, player.z + dz * 1.6);
        return true;
    }

    // ---------- each frame ----------
    update(dt: number, busy: boolean) {
        const keys = this.keys;
        this.keys = { enter: false, e: false };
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
        if (!this.placed) return;

        if (this.inside) {
            const me = this.toLocal(player.x, player.z);
            if (Math.hypot(me.x, me.z) > 40 || Math.abs(player.y - this.origin.y) > 3) { this.goOut(false); return; }
            // (the same light at any hour: the camera's exposure follows the daylight)
            const brightness = 0.72 / Math.max(0.2, app.scene.exposure);
            if (Math.abs(brightness - this.insideMaterial.emissiveIntensity) > 0.01) {
                this.insideMaterial.emissiveIntensity = brightness;
                this.insideMaterial.update();
            }
            const atDoor = me.z < DOOR_Z + 3.2 && Math.abs(me.x) < 1.3;
            const atBar = Math.hypot(me.x, me.z - 1.5) < 1.6 && me.z < 2.0;
            const bed = [DOMES[2], DOMES[3]].find(d => Math.hypot(me.x - d.c[0], me.z - d.c[1]) < d.r);
            this.showHint(atDoor ? 'ENTER: GO OUTSIDE'
                : atBar ? `E: A HOT PUNCH AT THE ICE BAR · ${formatChf(PUNCH)}`
                : bed ? `E: SPEND THE NIGHT IN THE IGLOO · ${formatChf(NIGHT)}`
                : 'IGLU-DORF');
            if (keys.enter && atDoor) this.fading = { t: 0, then: () => this.goOut(true), back: false };
            else if (keys.e && atBar) {
                if (spend(PUNCH)) showTrick('A HOT PUNCH AT THE ICE BAR', 2);
                else showTrick(`YOU NEED ${formatChf(PUNCH)}`, 1.6);
            } else if (keys.e && bed) {
                if (!spend(NIGHT)) showTrick(`YOU NEED ${formatChf(NIGHT)}`, 1.6);
                else this.fading = {
                    t: 0, back: false, then: () => {
                        const now = clockMinutes();
                        setClock(8 * 60);
                        showTrick(now > 18 * 60 || now < 6 * 60 ? 'A NIGHT IN THE IGLOO ... GOOD MORNING! 8:00' : 'A LONG REST IN THE IGLOO ... GOOD MORNING! 8:00', 3);
                    }
                };
            }
            return;
        }

        // outside: at the door?
        const me = this.toLocal(player.x, player.z);
        const near = Math.hypot(me.x, me.z - (DOOR_Z - 1.0)) < DOOR_REACH;
        if (!near || busy || player.riding || player.airborne || player.gliding || player.wingsuit || player.sledding
            || player.indoors || player.climbing || player.crashTimer > 0 || player.speed > 3) {
            this.showHint('');
            return;
        }
        this.showHint('ENTER: THE IGLU-DORF');
        if (keys.enter) this.fading = { t: 0, then: () => this.goIn(), back: false };
    }

    private showHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }
}
