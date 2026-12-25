import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { player } from '../player';
import { skier } from '../skier';
import { setIndoorView, snapCamera } from '../camera';
import { setFade } from '../hud';
import { settings } from '../settings';
import { formatTime } from '../career';
import { vertexColorMaterial } from '../materials';
import { limb } from './resortSkiers.ts';
import { TEAM } from './raceOpponents.ts';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// THE PODIUM
// Finish a race in the top three and you go up on the podium, as at a
// real race: a moment after the finish the picture fades, and there is
// the podium in the finish area, the three of you on it (the winner in
// the middle, highest, second on the winner's right, third on the
// left), a sponsors' wall behind, trophies, confetti and the crowd
// cheering, filmed like television: the camera slowly moving in.
// Then the results board. ENTER or X skips it.
// --------------------------------------------------

export interface PodiumRacer { name: string; nation: string; time: number; you: boolean }

const WAIT = 1.6;               // seconds after the finish before it fades
const FADE = 0.5;               // seconds to fade out (and in again)
const SHOW = 8;                 // seconds on the podium
const BEHIND = 22;              // metres past the finish line
const HEIGHTS = [0.9, 0.62, 0.42];      // the steps: 1st, 2nd, 3rd
const STEP_AT = [0, -1.5, 1.5];         // ...across (2nd on the winner's right: -x as they face +z)
const STEP_W = 1.4, STEP_D = 1.15;
const CONFETTI = 600;
const GOLD: RGB = [222, 182, 70], SILVER: RGB = [205, 208, 215], BRONZE: RGB = [184, 118, 64];

type Phase = 'idle' | 'wait' | 'fadeOut' | 'show' | 'fadeBack' | 'fadeIn';

export class RacePodium {
    private readonly ground: ResortGround;
    private readonly macro: MacroMaps;
    private readonly card: HTMLDivElement;
    private readonly shiny: pc.StandardMaterial;
    private readonly paper: pc.StandardMaterial;
    private phase: Phase = 'idle';
    private time = 0;
    private root: pc.Entity | null = null;
    private meshes: pc.Mesh[] = [];
    private materials: pc.Material[] = [];
    private racers: PodiumRacer[] = [];
    private title = '';
    private onDone: (() => void) | null = null;
    private cheer: (() => void) | null = null;
    private at = { x: 0, y: 0, z: 0, fx: 0, fz: 0 };   // the podium's middle, and the way it faces (up the slope)
    private hold = { x: 0, z: 0 };                     // where you wait meanwhile
    // the confetti
    private confetti: { mesh: pc.Mesh; positions: Float32Array; p: Float32Array; v: Float32Array; spin: Float32Array; alive: number } | null = null;

    constructor(ground: ResortGround, macro: MacroMaps, hudRoot: Element) {
        this.ground = ground;
        this.macro = macro;
        this.card = document.createElement('div');
        this.card.className = 'podium-card';
        hudRoot.appendChild(this.card);
        // the trophies: polished metal
        this.shiny = new pc.StandardMaterial();
        this.shiny.diffuseVertexColor = true;
        this.shiny.useMetalness = true;
        this.shiny.metalness = 0.85;
        this.shiny.gloss = 0.78;
        this.shiny.update();
        // the confetti: bright paper, both sides
        this.paper = new pc.StandardMaterial();
        this.paper.diffuseVertexColor = true;
        this.paper.emissive = new pc.Color(0.5, 0.5, 0.5);
        this.paper.emissiveVertexColor = true;
        this.paper.cull = pc.CULLFACE_NONE;
        this.paper.update();
    }

    get active(): boolean {
        return this.phase !== 'idle';
    }

    // The race is over, you're in the top three: `finish` is the finish
    // line's middle and the way down the course there
    // (`wait`: seconds before it fades: shorter straight after the replay)
    private wait = WAIT;
    start(finish: { x: number; z: number; dx: number; dz: number }, racers: PodiumRacer[], title: string, cheer: () => void, onDone: () => void, wait = WAIT) {
        this.wait = wait;
        this.stop();
        this.racers = racers.slice(0, 3);
        this.title = title;
        this.cheer = cheer;
        this.onDone = onDone;
        const x = finish.x + finish.dx * BEHIND, z = finish.z + finish.dz * BEHIND;
        this.at = { x, y: 0, z, fx: -finish.dx, fz: -finish.dz };
        this.phase = 'wait';
        this.time = 0;
        this.show();
    }

    // ENTER or X: straight to the results
    skip() {
        if (this.phase === 'wait' || this.phase === 'fadeOut') this.end();
        else if (this.phase === 'show') { this.phase = 'fadeBack'; this.time = 0; }
    }

    update(dt: number) {
        if (this.phase === 'idle') return;
        this.time += dt;
        if (this.phase === 'wait') {
            if (this.time >= this.wait) { this.phase = 'fadeOut'; this.time = 0; }
            return;
        }
        if (this.phase === 'fadeOut') {
            setFade(this.time / FADE);
            if (this.time >= FADE) {
                setFade(1);
                this.build();
                this.phase = 'show';
                this.time = 0;
            }
            return;
        }
        // (meanwhile you wait out of the picture)
        player.x = this.hold.x;
        player.z = this.hold.z;
        player.speed = 0;
        if (this.phase === 'show') {
            setFade(1 - this.time / FADE);
            if (this.time > 0.6 && !this.card.classList.contains('open')) this.card.classList.add('open');
            if (this.time > 0.9 && this.confetti && this.confetti.alive === 0) this.fire();
            this.updateConfetti(dt);
            if (this.time >= SHOW) { this.phase = 'fadeBack'; this.time = 0; }
            return;
        }
        if (this.phase === 'fadeBack') {
            this.updateConfetti(dt);
            setFade(this.time / FADE);
            if (this.time >= FADE) {
                setFade(1);
                this.takeDown();
                this.phase = 'fadeIn';
                this.time = 0;
            }
            return;
        }
        if (this.phase === 'fadeIn') {
            setFade(1 - this.time / FADE);
            if (this.time >= FADE) this.end();
        }
    }

    // Away now (the race was left or started again)
    stop() {
        if (this.phase === 'idle') return;
        this.takeDown();
        setFade(0);
        this.phase = 'idle';
        this.onDone = null;
    }

    private end() {
        this.takeDown();
        setFade(0);
        this.phase = 'idle';
        const done = this.onDone;
        this.onDone = null;
        done?.();
    }

    // ---------- PUTTING IT UP ----------

    private build() {
        const g = this.ground;
        const { x, z, fx, fz } = this.at;
        // (the podium's right, as you look at it: its local +x)
        const heading = Math.atan2(fx, fz) * 180 / Math.PI;
        const rad = heading * Math.PI / 180;
        const ax = Math.cos(rad), az = -Math.sin(rad);
        // standing on the highest snow under it, its feet sunk into the rest
        let top = -Infinity;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            top = Math.max(top, g.surfaceHeight(x + ax * sx * 2.4 + fx * sz * 1.3, z + az * sx * 2.4 + fz * sz * 1.3));
        }
        this.at.y = top;
        const root = new pc.Entity('Podium');
        root.setPosition(x, top, z);
        root.setEulerAngles(0, heading, 0);
        app.root.addChild(root);
        this.root = root;

        // the steps: white blocks with a dark rim, the place on the front
        const steps = new MeshBuilder();
        for (let k = 0; k < 3; k++) {
            const h = HEIGHTS[k], cx = STEP_AT[k];
            steps.addRoundedBox([cx, (h - 2) / 2, 0], [STEP_W, h + 2, STEP_D], 0.03, [238, 240, 244]);
            steps.addRoundedBox([cx, h + 0.01, 0], [STEP_W + 0.02, 0.04, STEP_D + 0.02], 0.2, [30, 52, 110]);
        }
        // the sponsors' wall behind, on posts
        const wall = new MeshBuilder();
        for (const sx of [-4.6, 4.6]) wall.addBeam([sx, -1.5, -1.0], [sx, 3.3, -1.0], 0.06, [40, 40, 44], 6);
        this.add(root, steps, vertexColorMaterial);
        this.add(root, wall, vertexColorMaterial);
        // (pictures: the wall's print, the place numbers)
        const print = new MeshBuilder();
        print.addSurface(1, 1, (r, c) => [-4.7 + 9.4 * c, 0.1 + r * 3.1, -0.95], { uv: (r, c) => [c, 1 - r], color: () => [255, 255, 255], facing: [0, 0, 1] });
        this.add(root, print, this.wallMaterial());
        for (let k = 0; k < 3; k++) {
            const n = new MeshBuilder();
            const cx = STEP_AT[k], h = HEIGHTS[k];
            n.addSurface(1, 1, (r, c) => [cx - 0.28 + 0.56 * c, h * 0.5 - 0.28 + r * 0.56, STEP_D / 2 + 0.02], { uv: (r, c) => [c, 1 - r], color: () => [255, 255, 255], facing: [0, 0, 1] });
            this.add(root, n, this.numberMaterial(String(k + 1)));
        }

        // the three of you, each with a trophy
        const outfit = settings.outfit;
        const hex = (c: string): RGB => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
        this.racers.forEach((r, k) => {
            const team = TEAM[r.nation] ?? TEAM.SUI;
            const look = r.you
                ? { jacket: hex(outfit.jacket), pants: hex(outfit.pants), helmet: hex(outfit.helmet), skis: hex(outfit.skis) }
                : { jacket: team.suit, pants: team.suit, helmet: team.helmet, skis: team.trim };
            const winner = k === 0;
            const person = buildPerson({ jacket: look.jacket, pants: look.pants, cap: look.helmet, trim: r.you ? look.skis : team.trim }, winner, seedOf(r.name));
            const e = this.add(root, person, vertexColorMaterial, true);
            e.setLocalPosition(STEP_AT[k], HEIGHTS[k], -0.05);
            // (the others turned a little towards the winner)
            e.setLocalEulerAngles(0, k === 1 ? 12 : k === 2 ? -12 : 0, 0);
            const cup = new MeshBuilder();
            this.trophy(cup, winner ? [0, 1.93, 0.07] : [0.27, 1.6, 0.17], [GOLD, SILVER, BRONZE][k], winner ? 1.15 : 0.9);
            const t = this.add(root, cup, this.shiny, true);
            t.setLocalPosition(STEP_AT[k], HEIGHTS[k], -0.05);
            t.setLocalEulerAngles(0, k === 1 ? 12 : k === 2 ? -12 : 0, 0);
        });

        // the confetti, ready to go
        const positions = new Float32Array(CONFETTI * 4 * 3);
        const colors = new Uint8ClampedArray(CONFETTI * 4 * 4);
        const indices: number[] = [];
        const palette: RGB[] = [[230, 40, 50], [250, 250, 250], [255, 205, 40], [40, 120, 230], [60, 190, 90], [240, 120, 200]];
        for (let i = 0; i < CONFETTI; i++) {
            const c = palette[i % palette.length];
            for (let v = 0; v < 4; v++) colors.set([c[0], c[1], c[2], 255], (i * 4 + v) * 4);
            indices.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
        }
        const mesh = new pc.Mesh(app.graphicsDevice);
        const normals = new Float32Array(CONFETTI * 4 * 3);
        for (let v = 0; v < CONFETTI * 4; v++) normals[v * 3 + 1] = 1;
        mesh.setPositions(positions);
        mesh.setNormals(normals);
        mesh.setColors32(colors);
        mesh.setIndices(indices);
        mesh.update(pc.PRIMITIVE_TRIANGLES, false);
        const mi = new pc.MeshInstance(mesh, this.paper);
        mi.cull = false;
        const ce = new pc.Entity('confetti');
        ce.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
        root.addChild(ce);
        this.meshes.push(mesh);
        this.confetti = { mesh, positions, p: new Float32Array(CONFETTI * 3), v: new Float32Array(CONFETTI * 3), spin: new Float32Array(CONFETTI * 2), alive: 0 };

        // you wait just behind the camera, out of the picture
        this.hold = { x: x + fx * 30, z: z + fz * 30 };
        skier.enabled = false;
        document.body.classList.add('podium-on');
        // the television camera: in front, a little above, moving slowly in
        setIndoorView((position, target) => this.view(position, target));
        snapCamera();
    }

    private add(root: pc.Entity, builder: MeshBuilder, material: pc.Material, shadows = true): pc.Entity {
        const mesh = builder.toMesh(app.graphicsDevice);
        this.meshes.push(mesh);
        const e = new pc.Entity('podium piece');
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, material)], castShadows: shadows, receiveShadows: true });
        root.addChild(e);
        return e;
    }

    // A cup on a dark foot, its handles either side; `base` is its bottom
    private trophy(m: MeshBuilder, base: Vec3Tuple, metal: RGB, size: number) {
        const [x, y, z] = base, k = size;
        m.addCylinder(x, y, z, 0.05 * k, 0.05 * k, 12, [40, 30, 24]);
        m.addLoft([
            { x, y: y + 0.05 * k, z, w: 0.035 * k, d: 0.035 * k },
            { x, y: y + 0.08 * k, z, w: 0.014 * k, d: 0.014 * k },
            { x, y: y + 0.13 * k, z, w: 0.016 * k, d: 0.016 * k },
            { x, y: y + 0.16 * k, z, w: 0.05 * k, d: 0.05 * k },
            { x, y: y + 0.24 * k, z, w: 0.075 * k, d: 0.075 * k },
            { x, y: y + 0.29 * k, z, w: 0.085 * k, d: 0.085 * k }
        ], { sides: 16, steps: 3, color: () => metal, open: 'end' });
        for (const s of [-1, 1]) {
            const h: Vec3Tuple[] = [];
            for (let i = 0; i <= 6; i++) {
                const a = Math.PI * i / 6;
                h.push([x + s * (0.075 + Math.sin(a) * 0.04) * k, y + (0.25 - 0.08 * (1 - Math.cos(a))) * k, z]);
            }
            m.addTube(h, 0.008 * k, 6, metal);
        }
    }

    private takeDown() {
        setIndoorView(null);
        if (this.root) {
            this.root.destroy();
            this.root = null;
            skier.enabled = true;
            snapCamera();
        }
        for (const m of this.meshes) m.destroy();
        this.meshes = [];
        for (const m of this.materials) m.destroy();
        this.materials = [];
        this.confetti = null;
        this.card.classList.remove('open');
        document.body.classList.remove('podium-on');
    }

    // ---------- THE CAMERA ----------

    private view(position: pc.Vec3, target: pc.Vec3): boolean {
        const { x, y, z, fx, fz } = this.at;
        const t = Math.min(1, this.time / SHOW);
        const ease = t * t * (3 - 2 * t);
        const back = 9.5 - 4 * ease, side = 2.6 * (1 - ease) - 0.6;
        const rx = -fz, rz = fx;
        const px = x + fx * back + rx * side, pz = z + fz * back + rz * side;
        const py = Math.max(y + 1.7 + back * 0.05, this.ground.surfaceHeight(px, pz) + 1.4);
        position.set(px, py, pz);
        target.set(x, y + 1.55, z);
        return true;
    }

    // ---------- CONFETTI ----------

    // out of two cannons either side, up and over the podium
    private fire() {
        const c = this.confetti!;
        this.cheer?.();
        for (let i = 0; i < CONFETTI; i++) {
            const s = i % 2 ? 1 : -1;
            c.p.set([s * 3.4, 0.8, 0.4], i * 3);
            const up = 9 + Math.random() * 5;
            c.v.set([-s * (1.6 + Math.random() * 2.4), up, (Math.random() - 0.3) * 2.5], i * 3);
            c.spin.set([Math.random() * 6.28, 4 + Math.random() * 8], i * 2);
        }
        c.alive = CONFETTI;
    }

    private updateConfetti(dt: number) {
        const c = this.confetti;
        if (!c || c.alive === 0) return;
        const S = 0.035;
        for (let i = 0; i < CONFETTI; i++) {
            const j = i * 3;
            // (paper: falls slowly, drifting and fluttering)
            const drag = Math.exp(-2.2 * dt);
            c.v[j] *= drag; c.v[j + 2] *= drag;
            c.v[j + 1] = c.v[j + 1] * drag - 6 * dt;
            if (c.v[j + 1] < -1.1) c.v[j + 1] = -1.1;
            c.spin[i * 2] += c.spin[i * 2 + 1] * dt;
            const a = c.spin[i * 2];
            c.p[j] += (c.v[j] + Math.sin(a * 0.7 + i) * 0.4) * dt;
            c.p[j + 1] = Math.max(-0.5, c.p[j + 1] + c.v[j + 1] * dt);
            c.p[j + 2] += c.v[j + 2] * dt;
            const ux = Math.cos(a) * S, uy = Math.sin(a) * S, wz = S * 0.8, wx = Math.sin(a * 1.3) * S * 0.5;
            const [px, py, pz] = [c.p[j], c.p[j + 1], c.p[j + 2]];
            c.positions.set([
                px - ux - wx, py - uy, pz - wz,
                px + ux - wx, py + uy, pz - wz,
                px + ux + wx, py + uy, pz + wz,
                px - ux + wx, py - uy, pz + wz
            ], i * 12);
        }
        c.mesh.setPositions(c.positions);
        c.mesh.update(pc.PRIMITIVE_TRIANGLES, false);
    }

    // ---------- PICTURES ----------

    private canvasMaterial(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): pc.StandardMaterial {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        draw(canvas.getContext('2d')!);
        const texture = new pc.Texture(app.graphicsDevice, { width, height, mipmaps: true, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE });
        texture.setSource(canvas);
        const m = new pc.StandardMaterial();
        m.diffuseMap = texture;
        m.useMetalness = true;
        m.metalness = 0;
        m.gloss = 0.3;
        m.cull = pc.CULLFACE_NONE;
        applyMountainLight(m, this.macro);
        m.update();
        this.materials.push(m);
        return m;
    }

    // the wall: the race's name over and over, in rows, as on a real one
    private wallMaterial(): pc.StandardMaterial {
        const words = this.title.toUpperCase();
        return this.canvasMaterial(1024, 340, ctx => {
            ctx.fillStyle = '#1d3f8f';
            ctx.fillRect(0, 0, 1024, 340);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = 'bold 30px Arial, Helvetica, sans-serif';
            for (let row = 0; row < 4; row++) {
                ctx.fillStyle = row % 2 ? '#ffffff' : '#ffd23c';
                const text = row % 2 ? words : 'ZERMATT · MATTERHORN';
                const step = ctx.measureText(text).width + 60;
                const offset = row % 2 ? 0 : step / 2;
                for (let x = offset - step; x < 1024 + step; x += step) ctx.fillText(text, x, 45 + row * 82);
            }
        });
    }

    private numberMaterial(text: string): pc.StandardMaterial {
        return this.canvasMaterial(128, 128, ctx => {
            ctx.fillStyle = '#1d3f8f';
            ctx.fillRect(0, 0, 128, 128);
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = 'bold 96px Arial, Helvetica, sans-serif';
            ctx.fillText(text, 64, 70);
        });
    }

    // ---------- ON SCREEN ----------

    // (filled in when it opens: names, nations and times, like a TV caption)
    show() {
        const winner = this.racers[0]?.time ?? 0;
        this.card.innerHTML = `
            <div class="podium-title">PODIUM · ${this.title}</div>
            ${this.racers.map((r, k) => `
                <div class="podium-row${r.you ? ' you' : ''}">
                    <span class="podium-place p${k + 1}">${k + 1}</span>
                    <span class="podium-name">${r.name}</span>
                    <span class="podium-nation">${r.nation}</span>
                    <span class="podium-time">${k ? `+${(r.time - winner).toFixed(2)}` : formatTime(r.time)}</span>
                </div>`).join('')}
            <div class="podium-keys">ENTER SKIP</div>`;
    }
}

// ---------- THE PEOPLE ON THE PODIUM ----------

// (a number from a name: the same person always looks the same)
function seedOf(name: string): number {
    let h = 7;
    for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 100003;
    return h;
}

const SKINS: RGB[] = [[236, 192, 160], [224, 172, 138], [198, 140, 104], [160, 108, 76], [245, 205, 178]];
const HAIRS: RGB[] = [[60, 40, 26], [96, 64, 38], [150, 110, 62], [214, 180, 120], [30, 26, 24]];
const BOOT: RGB = [40, 43, 50];

// Someone standing on the podium after a race: in ski boots, the team
// jacket zipped up, a cap and sunglasses, as real racers stand there. The
// winner holds the trophy up over their head with both hands; the others
// hold theirs up in the right hand, the left arm by their side. Standing
// on its feet at 0, facing +z, about 1.8 m tall.
function buildPerson(look: { jacket: RGB; pants: RGB; cap: RGB; trim: RGB }, winner: boolean, seed: number): MeshBuilder {
    const m = new MeshBuilder();
    const skin = SKINS[seed % SKINS.length], hair = HAIRS[(seed >> 3) % HAIRS.length];
    const darker = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
    for (const s of [-1, 1]) {
        const x = 0.1 * s;
        // ski boots: a hard shell to mid-calf, buckles
        m.addLoft([
            { x, y: 0.0, z: 0.04, w: 0.06, d: 0.155 },
            { x, y: 0.06, z: 0.04, w: 0.064, d: 0.15 },
            { x, y: 0.18, z: 0.03, w: 0.066, d: 0.1 },
            { x, y: 0.34, z: 0.02, w: 0.064, d: 0.08 }
        ], { sides: 12, steps: 2, power: 0.7, color: () => BOOT });
        for (const y of [0.13, 0.22, 0.3]) m.addRoundedBox([x + 0.062 * s, y, 0.04], [0.012, 0.018, 0.05], 0.5, [150, 155, 160]);
        // legs: trousers over the boots, knees nearly straight
        const ankle: Vec3Tuple = [x, 0.3, 0.02], knee: Vec3Tuple = [x * 1.02, 0.52, 0.03], hip: Vec3Tuple = [x * 1.0, 0.92, -0.01];
        limb(m, ankle, knee, [0.068, 0.062], look.pants, 1.04);
        limb(m, knee, hip, [0.064, 0.085], look.pants, 1.05);
        m.addEllipsoid(knee, [0.064, 0.066, 0.068], { sides: 10, stacks: 7, color: look.pants });
    }
    // hips and the jacket: a fitted team jacket, a stripe across the chest, the zip
    m.addEllipsoid([0, 0.95, -0.01], [0.17, 0.1, 0.12], { sides: 14, stacks: 8, color: look.pants });
    m.addLoft([
        { y: 0.9, z: -0.01, w: 0.175, d: 0.13 },
        { y: 1.05, z: 0.0, w: 0.162, d: 0.118 },
        { y: 1.2, z: 0.01, w: 0.17, d: 0.12 },
        { y: 1.33, z: 0.01, w: 0.19, d: 0.118 },
        { y: 1.42, z: 0.0, w: 0.19, d: 0.1 },
        { y: 1.47, z: 0.0, w: 0.09, d: 0.075 }
    ], { sides: 18, steps: 3, color: (along, angle) => {
        if (Math.abs(Math.cos(angle)) < 0.05 && Math.sin(angle) > 0) return darker(look.jacket, 0.55);
        if (along > 0.52 && along < 0.62) return look.trim;
        return look.jacket;
    } });
    // the collar, up round the neck
    m.addLoft([
        { y: 1.44, z: 0.0, w: 0.078, d: 0.07 },
        { y: 1.53, z: 0.0, w: 0.068, d: 0.064 }
    ], { sides: 12, steps: 1, color: () => darker(look.jacket, 0.8), open: 'both' });
    // neck and head: the face, ears, a nose, sunglasses, hair at the
    // back and sides, a cap with its peak
    const head: Vec3Tuple = [0, 1.665, 0.01];
    m.addBeam([0, 1.48, 0], [0, 1.58, 0.005], 0.048, skin, 10);
    m.addEllipsoid(head, [0.082, 0.108, 0.098], { sides: 16, stacks: 10, color: skin });
    m.addEllipsoid([0, 1.6, 0.06], [0.06, 0.05, 0.05], { sides: 12, stacks: 6, color: skin });          // jaw and chin
    m.addEllipsoid([0, 1.655, 0.105], [0.014, 0.022, 0.02], { sides: 8, stacks: 5, color: darker(skin, 0.95) });   // nose
    for (const s of [-1, 1]) m.addEllipsoid([0.083 * s, 1.665, 0.0], [0.014, 0.028, 0.02], { sides: 8, stacks: 5, color: darker(skin, 0.92) });
    m.addEllipsoid([0, 1.675, -0.012], [0.088, 0.105, 0.098], { sides: 16, stacks: 10, from: Math.PI * 0.3, to: Math.PI * 0.62, color: hair });
    // (the sunglasses: a dark band across the eyes, round the front)
    m.addSurface(1, 10, (r, c) => {
        const a = (-62 + 124 * c / 10) * Math.PI / 180;
        return [Math.sin(a) * 0.088, 1.678 + r * 0.032, 0.012 + Math.cos(a) * 0.094];
    }, { facing: [0, 0, 1], color: () => [18, 20, 24] });
    // the cap: a crown, a button on top, the peak
    m.addEllipsoid([0, 1.705, 0.0], [0.094, 0.075, 0.104], { sides: 16, stacks: 7, to: Math.PI * 0.5, color: look.cap });
    m.addEllipsoid([0, 1.78, 0.0], [0.014, 0.008, 0.014], { sides: 8, stacks: 3, color: look.cap });
    m.addEllipsoid([0, 1.705, 0.12], [0.075, 0.008, 0.06], { sides: 14, stacks: 3, color: darker(look.cap, 0.85) });
    // arms: the winner both up, holding the trophy over the head; the
    // others the right arm up with theirs, the left down by their side
    for (const s of [-1, 1]) {
        const shoulder: Vec3Tuple = [0.19 * s, 1.41, 0.0];
        const up = winner || s > 0;
        const elbow: Vec3Tuple = winner ? [0.27 * s, 1.62, 0.02] : up ? [0.31 * s, 1.37, 0.12] : [0.22 * s, 1.14, -0.01];
        const wrist: Vec3Tuple = winner ? [0.15 * s, 1.86, 0.06] : up ? [0.28 * s, 1.56, 0.16] : [0.23 * s, 0.9, 0.04];
        const hand: Vec3Tuple = winner ? [0.11 * s, 1.92, 0.07] : up ? [0.27 * s, 1.62, 0.17] : [0.23 * s, 0.83, 0.05];
        limb(m, shoulder, elbow, [0.055, 0.046], look.jacket, 1.06);
        limb(m, elbow, wrist, [0.046, 0.036], look.jacket, 1.03);
        m.addEllipsoid(shoulder, [0.06, 0.06, 0.06], { sides: 10, stacks: 7, color: look.jacket });
        m.addEllipsoid(elbow, [0.047, 0.047, 0.047], { sides: 8, stacks: 6, color: look.jacket });
        // (bare hands: the gloves are off for the trophy)
        m.addEllipsoid(hand, [0.036, 0.048, 0.03], { sides: 10, stacks: 7, color: skin });
    }
    return m;
}
