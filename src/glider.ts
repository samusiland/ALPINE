import * as pc from 'playcanvas';
import { app, sun, lighting } from './engine';
import { player } from './player';
import { harnessPoint, handPoint, showPoles, pelvisJoint } from './skier';
import { MeshBuilder } from './meshBuilder';
import type { Vec3Tuple } from './meshBuilder';

// --------------------------------------------------
// THE SPEED-FLYING WING (what you see; gliderFlight.ts does the flying)
//
// A real speed wing: an arched wing about 8 m across and 2.2 m deep in
// the middle, made of ~24 cells sewn between ribs. Air rams in through
// openings along the front and keeps the cells inflated, so the top
// surface puffs up between the ribs. Lines cascade from two risers at
// the hips (rows A, B, C) and split into thinner lines up to the
// underside; the brake lines run from the hands to the trailing edge.
//
// The wing is one mesh that is reshaped every frame: it unfolds and
// fills when opened, the trailing edge pulls down on the side you brake,
// it ripples a little in the wind and collapses behind you on landing.
// --------------------------------------------------

const LINE_LENGTH = 4.5;        // harness to the middle of the wing (m)
const ARC = 0.98;               // radians from the middle to a tip (~56°)
const CENTRE_CHORD = 2.2;       // depth of the wing in the middle (m)
const CELLS = 24;
const SPAN_STEPS = 96;          // mesh detail across the wing (4 per cell)
const PROFILE_STEPS = 44;       // ...and round the airfoil
const COLLAPSE_TIME = 1.1;      // seconds to fall in behind you after landing

// Colours, in panels that follow the cells as on a real wing. Top:
// orange with a navy nose band, navy tips and two white cells; bottom:
// a lighter orange (sunlight comes through the cloth), navy tips.
const ORANGE: Vec3Tuple = [232, 84, 26];
const NAVY: Vec3Tuple = [22, 34, 70];
const WHITE: Vec3Tuple = [236, 238, 240];
const UNDERSIDE: Vec3Tuple = [238, 146, 98];
const INTAKE: Vec3Tuple = [26, 26, 30];
const NAVY_CELLS = 3;           // cells at each tip
const WHITE_CELLS = [7, 16];    // counted from the right tip

function ease(t: number) {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
}

// Points along the chord bunch up at the rounded nose
function profileX(a: number) {
    return (1 - Math.cos(Math.PI * a)) / 2;
}

// Half the airfoil's thickness at x (0 nose .. 1 tail), as a share of
// the chord, for a profile `ratio` thick (the NACA 4-digit formula)
function halfThickness(x: number, ratio: number) {
    return 5 * ratio * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
}

// Smooth bumpy noise for the crumpled cloth (repeatable)
function crumple(s: number, x: number, k: number) {
    return Math.sin(s * 23.1 + x * 7.3 + k * 1.7) * 0.6 + Math.sin(s * 51.7 - x * 13.9 + k * 4.1) * 0.4;
}

// Where the wing is right now: how open it is, the hands, the wind
interface WingShape {
    open: number;               // 0 = a bundle of cloth .. 1 = fully inflated
    pullLeft: number;           // 0..1 left brake (trailing edge down on the left)
    pullRight: number;
    time: number;
    flutter: number;            // how much the wind shakes it
}

// One point of the wing surface in the wing's own space: x across
// (+ = left), y up from the harness, z forwards. `s` -1..1 across the
// span, `x` 0..1 along the chord, top or bottom surface.
function wingPoint(shape: WingShape, s: number, x: number, top: boolean, out: number[], mid?: number[]) {
    const e = ease(shape.open);
    const tip = Math.abs(s);

    // Planform: elliptical with rounded tips, thinner airfoil out there
    const chord = CENTRE_CHORD * Math.pow(Math.max(0, 1 - s * s), 0.55) * (0.65 + 0.35 * e);
    const ratio = (0.15 - 0.04 * tip) * (0.1 + 0.9 * e * e);

    // The cells puff up between the ribs (no puff right at a rib)
    const cell = ((s + 1) / 2 * CELLS) % 1;
    const puff = Math.sin(Math.PI * cell);
    let h = halfThickness(x, ratio) * chord;
    if (top) h *= 1 + 0.12 * puff * e;
    else h *= 1 + 0.05 * puff * e;
    // the open air intakes at the nose (underneath, between the ribs)
    if (!top && x < 0.05 && cell > 0.12 && cell < 0.88) h *= 0.55;

    // Camber, brakes pulling the tail down, and the wind
    let camber = 4 * 0.035 * chord * x * (1 - x);
    const pull = s > 0 ? shape.pullLeft : shape.pullRight;
    const brakeReach = ease(tip * 1.3 - 0.15);
    if (x > 0.62) camber -= pull * brakeReach * ((x - 0.62) / 0.38) ** 2 * 0.24 * chord;
    camber += Math.sin(shape.time * 23 + s * 17) * x ** 3 * 0.012 * chord * shape.flutter;

    // Across the span: an arch, flatter in the middle, curling at the tips
    const theta = ARC * (0.7 * s + 0.3 * s * s * s) * (0.3 + 0.7 * e);
    const radius = LINE_LENGTH * (0.55 + 0.45 * e);
    const along = (0.25 - x) * chord;
    const lift = camber + (top ? h : -h);

    // Unopened: a crumpled bundle
    const mess = 0.35 * (1 - e) * CENTRE_CHORD;
    const nx = crumple(s, x, top ? 1 : 2) * mess;
    const ny = crumple(x, s, 3) * mess;
    const nz = crumple(s + x, s - x, 5) * mess;

    const r = radius + lift + ny;
    out[0] = r * Math.sin(theta) + nx;
    out[1] = r * Math.cos(theta);
    out[2] = along + nz;
    if (mid) {
        const rm = radius + camber + ny;
        mid[0] = rm * Math.sin(theta) + nx;
        mid[1] = rm * Math.cos(theta);
        mid[2] = along + nz;
    }
}

// ---------- THE LINES ----------
// For each side: rows A (nose), B, C, each in 4 groups across the span
// that branch into 3 lines; the brake line splits to the trailing edge
const ROWS = [
    { x: 0.06, color: new pc.Color(0.85, 0.42, 0.14) },
    { x: 0.3, color: new pc.Color(0.78, 0.78, 0.74) },
    { x: 0.56, color: new pc.Color(0.78, 0.78, 0.74) }
];
const GROUPS = 4;
const BRAKE_COLOR = new pc.Color(0.92, 0.82, 0.25);
const RISER_COLOR = new pc.Color(0.08, 0.08, 0.1);
// The lines are drawn without lighting, so they are dimmed by hand to
// the light on the wing: as bright as the cloth at noon, down to a faint
// grey in the moonlight. At night the canopy shows faintly in its own
// colours (moonlight and the snow's glow on the cloth), not black.
const NOON_LIGHT = 1.56;         // (sun × 0.5 + sky × 2) × exposure at noon
const NIGHT_LINES = 0.08;
const NIGHT_WING = 0.035;

class Wing {
    private entity: pc.Entity;
    private mesh: pc.Mesh;
    private positions: Float32Array;
    private normals: Float32Array;
    private colors: Uint8Array;
    private mids: Float32Array;
    private carabiners: pc.Entity;
    private material: pc.StandardMaterial;
    private lineColor = new pc.Color();
    private glow = -1;
    private shown = 0;              // how open the wing looks (0 = packed away)
    private flying = false;
    private time = 0;
    private shape: WingShape = { open: 0, pullLeft: 0, pullRight: 0, time: 0, flutter: 1 };
    private point: number[] = [0, 0, 0];
    private mid: number[] = [0, 0, 0];

    // line drawing
    private rowLines: pc.Vec3[][] = ROWS.map(() => []);
    private brakeLines: pc.Vec3[] = [];
    private riserLines: pc.Vec3[] = [];
    private yaw = new pc.Quat();
    private roll = new pc.Quat();
    private pitch = new pc.Quat();
    private rotation = new pc.Quat();
    private left = new pc.Vec3();
    private right = new pc.Vec3();
    private centre = new pc.Vec3();
    private local = new pc.Vec3();
    private hand = new pc.Vec3();

    constructor() {
        const count = (SPAN_STEPS + 1) * (PROFILE_STEPS + 1);
        this.positions = new Float32Array(count * 3);
        this.normals = new Float32Array(count * 3);
        this.mids = new Float32Array(count * 3);
        this.colors = new Uint8Array(count * 4);

        // The colours are painted once
        for (let i = 0; i <= SPAN_STEPS; i++) {
            const s = -1 + 2 * i / SPAN_STEPS;
            for (let j = 0; j <= PROFILE_STEPS; j++) {
                const [x, top] = this.profile(j);
                const c = this.paint(s, x, top);
                this.colors.set([c[0], c[1], c[2], 255], (i * (PROFILE_STEPS + 1) + j) * 4);
            }
        }

        const indices: number[] = [];
        const at = (i: number, j: number) => i * (PROFILE_STEPS + 1) + j;
        for (let i = 0; i < SPAN_STEPS; i++) {
            for (let j = 0; j < PROFILE_STEPS; j++) {
                indices.push(at(i, j), at(i + 1, j), at(i, j + 1));
                indices.push(at(i, j + 1), at(i + 1, j), at(i + 1, j + 1));
            }
        }

        this.mesh = new pc.Mesh(app.graphicsDevice);
        this.mesh.clear(true, false);       // positions change every frame
        this.reshape();
        this.mesh.setIndices(indices);
        this.mesh.update();

        // Ripstop nylon: a soft sheen, seen from both sides
        const material = new pc.StandardMaterial();
        material.diffuse = new pc.Color(1, 1, 1);
        material.diffuseVertexColor = true;
        material.specular = new pc.Color(0.2, 0.2, 0.2);
        material.gloss = 0.5;
        material.cull = pc.CULLFACE_NONE;
        material.twoSidedLighting = true;
        material.emissive = new pc.Color(1, 1, 1);
        material.emissiveVertexColor = true;
        material.emissiveIntensity = 0;
        material.update();
        this.material = material;

        this.entity = new pc.Entity('Speed Wing');
        this.entity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(this.mesh, material)],
            castShadows: true
        });
        this.entity.enabled = false;
        app.root.addChild(this.entity);

        // Two steel carabiners on the harness, where the risers clip in
        this.carabiners = new pc.Entity('Carabiners');
        const b = new MeshBuilder();
        for (const side of [1, -1]) {
            const ring: Vec3Tuple[] = [];
            for (let k = 0; k < 14; k++) {
                const a = k / 14 * Math.PI * 2;
                ring.push([side * 0.2 + Math.cos(a) * 0.014, 0.1 + Math.sin(a) * 0.03, 0.02]);
            }
            b.addTube(ring, 0.0045, 6, [170, 174, 180], true);
        }
        const metal = new pc.StandardMaterial();
        metal.diffuseVertexColor = true;
        metal.specular = new pc.Color(0.6, 0.6, 0.6);
        metal.gloss = 0.8;
        metal.update();
        this.carabiners.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), metal)] });
        this.carabiners.enabled = false;
        pelvisJoint().addChild(this.carabiners);
    }

    // Round the airfoil: j = 0 is the tail on top, over the nose, and back
    // along the bottom to the tail
    private profile(j: number): [number, boolean] {
        const q = j / PROFILE_STEPS;
        return q <= 0.5 ? [profileX(1 - q * 2), true] : [profileX((q - 0.5) * 2), false];
    }

    private paint(s: number, x: number, top: boolean): Vec3Tuple {
        const position = (s + 1) / 2 * CELLS;
        const cell = position % 1;
        const index = Math.min(CELLS - 1, Math.floor(position));
        const rib = Math.min(cell, 1 - cell) < 0.06;
        const tipCell = index < NAVY_CELLS || index >= CELLS - NAVY_CELLS;
        let c: Vec3Tuple;
        if (top) {
            if (tipCell || x < 0.1) c = NAVY;
            else if (x < 0.14) c = WHITE;
            else if (WHITE_CELLS.includes(index)) c = WHITE;
            else c = ORANGE;
        } else {
            if (x < 0.05 && !rib) c = INTAKE;
            else if (tipCell) c = NAVY;
            else c = UNDERSIDE;
        }
        // the seams along the ribs are a touch darker
        const shade = rib ? 0.86 : 1;
        return [c[0] * shade, c[1] * shade, c[2] * shade];
    }

    // Works out every point (and which way it faces) for the current shape
    private reshape() {
        const P = this.positions, M = this.mids, N = this.normals;
        const row = PROFILE_STEPS + 1;
        for (let i = 0; i <= SPAN_STEPS; i++) {
            const s = -1 + 2 * i / SPAN_STEPS;
            for (let j = 0; j <= PROFILE_STEPS; j++) {
                const [x, top] = this.profile(j);
                wingPoint(this.shape, s, x, top, this.point, this.mid);
                const v = (i * row + j) * 3;
                P[v] = this.point[0]; P[v + 1] = this.point[1]; P[v + 2] = this.point[2];
                M[v] = this.mid[0]; M[v + 1] = this.mid[1]; M[v + 2] = this.mid[2];
            }
        }
        // Normals from the neighbours across and around, facing outwards
        for (let i = 0; i <= SPAN_STEPS; i++) {
            const i0 = Math.max(0, i - 1), i1 = Math.min(SPAN_STEPS, i + 1);
            for (let j = 0; j <= PROFILE_STEPS; j++) {
                const j0 = Math.max(0, j - 1), j1 = Math.min(PROFILE_STEPS, j + 1);
                const v = (i * row + j) * 3;
                const a = (i0 * row + j) * 3, b = (i1 * row + j) * 3;
                const c = (i * row + j0) * 3, d = (i * row + j1) * 3;
                const tx = P[b] - P[a], ty = P[b + 1] - P[a + 1], tz = P[b + 2] - P[a + 2];
                const ux = P[d] - P[c], uy = P[d + 1] - P[c + 1], uz = P[d + 2] - P[c + 2];
                let nx = uy * tz - uz * ty, ny = uz * tx - ux * tz, nz = ux * ty - uy * tx;
                let length = Math.hypot(nx, ny, nz);
                if (length < 1e-9) {
                    // (a tip, where the cloth meets in a point: face outwards)
                    nx = P[v] - M[v]; ny = P[v + 1] - M[v + 1] + 0.001; nz = P[v + 2] - M[v + 2];
                    length = Math.hypot(nx, ny, nz);
                }
                const outwards = nx * (P[v] - M[v]) + ny * (P[v + 1] - M[v + 1]) + nz * (P[v + 2] - M[v + 2]);
                const sign = outwards < 0 ? -1 / length : 1 / length;
                N[v] = nx * sign; N[v + 1] = ny * sign; N[v + 2] = nz * sign;
            }
        }
        this.mesh.setPositions(P);
        this.mesh.setNormals(N);
        this.mesh.setColors32(this.colors);
    }

    update(dt: number) {
        this.time += dt;
        if (player.gliding) {
            this.shown = player.wingOpen;
            this.flying = true;
        } else if (this.shown > 0) {
            // landed, crashed or let go: the wing falls in behind you
            this.shown = Math.max(0, this.shown - dt / COLLAPSE_TIME);
            this.flying = false;
        }
        const visible = this.shown > 0;
        if (this.entity.enabled !== visible) {
            this.entity.enabled = visible;
            this.carabiners.enabled = visible;
            showPoles(!visible);
        }
        if (!visible) return;

        // the faint glow of the cloth at night (only set when it changes)
        const glow = Math.round(NIGHT_WING * lighting.night * 1000) / 1000;
        if (glow !== this.glow) {
            this.glow = glow;
            this.material.emissiveIntensity = glow;
            this.material.update();
        }

        // The shape
        const bank = player.glideBank;
        this.shape.open = this.shown;
        this.shape.pullLeft = this.flying ? Math.max(player.glideBrake, Math.max(0, Math.min(1, bank / 40))) : 0.6;
        this.shape.pullRight = this.flying ? Math.max(player.glideBrake, Math.max(0, Math.min(1, -bank / 40))) : 0.6;
        this.shape.time = this.time;
        this.shape.flutter = this.flying ? 0.6 + player.speed / 25 : 3;
        this.reshape();
        this.mesh.update();

        // Where it is: above the harness, banked with the turn. It rises
        // from behind you as it opens and falls back behind you at the end.
        harnessPoint(1, this.left);
        harnessPoint(-1, this.right);
        this.centre.add2(this.left, this.right).mulScalar(0.5);
        const rise = -85 * (1 - ease(this.shown));
        this.yaw.setFromEulerAngles(0, player.heading, 0);
        this.roll.setFromEulerAngles(0, 0, this.flying ? -bank : 0);
        this.pitch.setFromEulerAngles(4 + 5 * player.glideSpeedBar - 9 * player.glideBrake + rise, 0, 0);
        this.rotation.mul2(this.yaw, this.roll).mul(this.pitch);
        this.entity.setPosition(this.centre);
        this.entity.setRotation(this.rotation);

        if (this.shown > 0.12) this.drawLines();
    }

    // A point on the underside, in the world
    private attachment(s: number, x: number, out: pc.Vec3): pc.Vec3 {
        wingPoint(this.shape, s, x, false, this.point);
        this.local.set(this.point[0], this.point[1], this.point[2]);
        return this.entity.getWorldTransform().transformPoint(this.local, out);
    }

    private drawLines() {
        const lines = this.rowLines;
        for (const list of lines) list.length = 0;
        this.brakeLines.length = 0;
        this.riserLines.length = 0;
        let used = 0;
        const vec = () => (this.pool[used] ??= new pc.Vec3(), this.pool[used++]);

        for (const side of [1, -1]) {
            const clip = side > 0 ? this.left : this.right;
            // the riser: a short strap of webbing from the carabiner towards the wing
            const mid = this.attachment(side * 0.45, 0.3, vec());
            const riserTop = vec().sub2(mid, clip).normalize().mulScalar(0.45).add(clip);
            for (const offset of [-0.012, 0, 0.012]) {
                this.riserLines.push(vec().set(clip.x, clip.y, clip.z + offset), vec().set(riserTop.x, riserTop.y, riserTop.z + offset));
            }

            ROWS.forEach((row, r) => {
                for (let g = 0; g < GROUPS; g++) {
                    // three attachment points in this group, across the span
                    const ends = [0.06, 0.15, 0.24].map(k => this.attachment(side * (g * 0.24 + k), row.x, vec()));
                    const average = vec().copy(ends[0]).add(ends[1]).add(ends[2]).mulScalar(1 / 3);
                    const split = vec().lerp(riserTop, average, 0.62);
                    lines[r].push(riserTop, split);
                    for (const end of ends) lines[r].push(split, end);
                }
            });

            // the brake line: from the fist to the outer trailing edge
            handPoint(side, this.hand);
            const fist = vec().copy(this.hand);
            const tails = [0.4, 0.55, 0.7, 0.85, 0.96].map(k => this.attachment(side * k, 0.99, vec()));
            const average = vec().set(0, 0, 0);
            for (const t of tails) average.add(t);
            average.mulScalar(1 / tails.length);
            const split = vec().lerp(fist, average, 0.7);
            this.brakeLines.push(fist, split);
            for (const t of tails) this.brakeLines.push(split, t);
        }

        // (the night here only once the twilight is nearly gone: until then
        // the light on the wing, as measured, says it all)
        const night = Math.max(0, (lighting.night - 0.7) / 0.3);
        const skyLight = (app.scene as unknown as { _skyboxIntensity: number })._skyboxIntensity;
        const day = Math.min(1, (sun.light!.intensity * 0.5 + skyLight * 2) * app.scene.exposure / NOON_LIGHT);
        const k = day * (1 - night) + NIGHT_LINES * night;
        const c = this.lineColor;
        const dim = (col: pc.Color) => c.set(col.r * k, col.g * k, col.b * k, 1);
        ROWS.forEach((row, r) => app.drawLines(lines[r], dim(row.color), true));
        app.drawLines(this.brakeLines, dim(BRAKE_COLOR), true);
        app.drawLines(this.riserLines, dim(RISER_COLOR), true);
    }

    private pool: pc.Vec3[] = [];
}

let wing: Wing | null = null;

// Called every frame after the skier has been posed
export function updateGlider(dt: number) {
    wing ??= new Wing();
    wing.update(dt);
}
