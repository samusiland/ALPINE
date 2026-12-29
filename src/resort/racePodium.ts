import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { player } from '../player';
import { skier } from '../skier';
import { setIndoorView, snapCamera } from '../camera';
import { setFade } from '../hud';
import { settings } from '../settings';
import { formatTime } from '../career';
import { vertexColorMaterial } from '../materials';
import { HAIRS, SKINS, standing, type Pose } from './figure.ts';
import { Body } from './people.ts';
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
    private people: { body: Body; cup: pc.Entity; winner: boolean; seed: number }[] = [];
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
            this.pose(this.time);
            if (this.time >= SHOW) { this.phase = 'fadeBack'; this.time = 0; }
            return;
        }
        if (this.phase === 'fadeBack') {
            this.updateConfetti(dt);
            this.pose(SHOW + this.time);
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
            const winner = k === 0, seed = seedOf(r.name);
            // (the team jacket, a cap and sunglasses, ski boots; the gloves off for the trophy)
            const body = new Body({
                jacket: look.jacket, pants: look.pants, trim: r.you ? look.skis : team.trim, cut: 'band', fit: 0.84, short: 0.6, hat: 'cap', hatColor: look.helmet,
                eyes: 'sunglasses', skin: SKINS[seed % SKINS.length], hair: HAIRS[(seed >> 3) % 5], hairCut: 'short', gloves: null, feet: 'boots', poles: false
            }, { name: 'podium', pose: () => standing() });
            root.addChild(body.entity);
            body.entity.setLocalPosition(STEP_AT[k], HEIGHTS[k] + 0.03, -0.05);
            // (the others turned a little towards the winner)
            body.entity.setLocalEulerAngles(0, k === 1 ? 12 : k === 2 ? -12 : 0, 0);
            const cup = new MeshBuilder();
            this.trophy(cup, [0, 0, 0], [GOLD, SILVER, BRONZE][k], winner ? 1.15 : 0.9);
            const t = this.add(body.entity, cup, this.shiny, true);
            this.people.push({ body, cup: t, winner, seed });
        });
        this.pose(0);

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

    // They come up, lift their trophies and wave them about
    private pose(t: number) {
        const smooth = (x: number) => { const k = Math.max(0, Math.min(1, x)); return k * k * (3 - 2 * k); };
        for (const { body, cup, winner, seed } of this.people) {
            const s = seed % 7, p: Pose = standing(), up = smooth((t - (winner ? 0.7 : 1.3 + s * 0.06)) / 0.9), sway = Math.sin(t * 2.4 + s);
            const pump = up * 0.035 * Math.sin(t * 5.2 + s);
            p.hips[1] -= 0.012 + 0.008 * Math.sin(t * 1.7 + s);
            p.chest = [3 - 9 * up * (winner ? 1 : 0.4) + 1.2 * Math.sin(t * 1.9 + s), 4 * sway * up, 2 * sway * up]; p.head = [-8 * up * (winner ? 1 : 0.3), 9 * Math.sin(t * 0.8 + s), 2 * sway];
            const to = (h: Pose['hands'][0], x: number, y: number, z: number, out: number) => { h.x += (x - h.x) * up; h.y += (y - h.y) * up; h.z += (z - h.z) * up; h.out += (out - h.out) * up; };
            const [left, right] = p.hands;
            if (winner) {
                // (both hands on it, from the chest to over the head)
                Object.assign(left, { x: 0.1, y: 1.2, z: 0.3, out: 0.5 });
                Object.assign(right, { x: -0.1, y: 1.2, z: 0.3, out: 0.5 });
                to(left, 0.1 + 0.03 * sway, 1.9 + pump, 0.14, 0.85);
                to(right, -0.1 + 0.03 * sway, 1.9 + pump, 0.14, 0.85);
            } else {
                Object.assign(left, { x: 0.15, y: 1.16, z: 0.3, out: 0.5 });
                to(left, 0.3 + 0.03 * sway, 1.74 + pump, 0.22, 0.8);
                // (a wave to the crowd with the other hand, now and then)
                const wave = up * smooth(Math.sin(t * 0.9 + s) * 3);
                right.x += (-0.42 + 0.08 * Math.sin(t * 8) - right.x) * wave; right.y += (1.62 - right.y) * wave; right.z += (0.16 - right.z) * wave; right.out += (0.9 - right.out) * wave;
            }
            body.pose = p;
            if (body.detail(cameraEntity.getPosition().distance(body.entity.getPosition()))) body.show();
            // (the cup stands in the hand, or between the two)
            if (winner) cup.setLocalPosition((left.x + right.x) / 2, left.y - 0.06, left.z + 0.03);
            else cup.setLocalPosition(left.x - 0.01, left.y + 0.02, left.z + 0.03);
            cup.setLocalEulerAngles(0, 0, winner ? -5 * sway * up : -4 * sway * up);
        }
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
        for (const { body } of this.people) body.free();
        this.people = [];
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
