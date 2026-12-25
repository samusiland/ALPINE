import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { soundSystem, soundOutput } from '../audio';

// --------------------------------------------------
// FIREWORKS OVER THE VILLAGE
// Rockets go up from a launch site, trailing sparks, and burst high
// over the roofs: round peonies, gold willows that hang and drift down,
// rings, and white crackling ones. Each burst lights up the village and
// the snow for a moment, and you hear it as far away as it is (sound
// takes a second to come 340 m).
//
// One mesh of camera-facing squares draws every spark (glowing, added
// onto what's behind), so a big finale costs no more than a few draws.
// show() starts a show of so many seconds; it builds up to a finale.
// --------------------------------------------------

const MAX = 6000;                    // sparks at once
const GRAVITY = 9.81;
const SPEED_OF_SOUND = 340;

// burst colours (r, g, b 0..1)
const COLOURS: [number, number, number][] = [
    [1, 0.18, 0.12], [1, 0.78, 0.3], [1, 1, 1], [0.25, 0.55, 1], [0.3, 1, 0.45], [1, 0.35, 0.8], [0.75, 0.45, 1]
];
const GOLD: [number, number, number] = [1, 0.7, 0.28];

type Kind = 'rocket' | 'trail' | 'spark' | 'willow' | 'crackle';
interface Shell { kind: 'peony' | 'willow' | 'ring' | 'crackle'; colour: [number, number, number]; second?: [number, number, number]; size: number }

export class Fireworks {
    private readonly mesh: pc.Mesh;
    private readonly positions = new Float32Array(MAX * 4 * 3);
    private readonly colours = new Uint8Array(MAX * 4 * 4);
    // the sparks (structure of arrays)
    private readonly x = new Float32Array(MAX); private readonly y = new Float32Array(MAX); private readonly z = new Float32Array(MAX);
    private readonly vx = new Float32Array(MAX); private readonly vy = new Float32Array(MAX); private readonly vz = new Float32Array(MAX);
    private readonly r = new Float32Array(MAX); private readonly g = new Float32Array(MAX); private readonly b = new Float32Array(MAX);
    private readonly age = new Float32Array(MAX); private readonly life = new Float32Array(MAX).fill(-1);
    private readonly size = new Float32Array(MAX);
    private readonly kind: Kind[] = new Array(MAX).fill('spark');
    private readonly shell: (Shell | null)[] = new Array(MAX).fill(null);
    private next = 0;
    private alive = 0;
    // the show
    private site = new pc.Vec3();
    private showLeft = 0;
    private showLength = 0;
    private launchIn = 0;
    private readonly flash: pc.Entity;
    private flashLevel = 0;

    constructor() {
        const uvs = new Float32Array(MAX * 4 * 2);
        const indices = new Uint32Array(MAX * 6);
        const normals = new Float32Array(MAX * 4 * 3);
        for (let i = 0; i < MAX; i++) {
            uvs.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
            const v = i * 4;
            indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
        }
        for (let i = 0; i < MAX * 4; i++) normals[i * 3 + 1] = 1;
        this.mesh = new pc.Mesh(app.graphicsDevice);
        this.mesh.setPositions(this.positions);
        this.mesh.setNormals(normals);
        this.mesh.setUvs(0, uvs);
        this.mesh.setColors32(this.colours);
        this.mesh.setIndices(indices);
        this.mesh.update();

        const material = new pc.StandardMaterial();
        material.useLighting = false;
        material.useSkybox = false;
        material.diffuse = new pc.Color(0, 0, 0);
        material.emissive = new pc.Color(1, 1, 1);
        material.emissiveMap = sparkTexture();
        material.emissiveVertexColor = true;
        material.blendType = pc.BLEND_ADDITIVE;
        material.depthWrite = false;
        material.cull = pc.CULLFACE_NONE;
        material.update();
        const instance = new pc.MeshInstance(this.mesh, material);
        instance.cull = false;
        const entity = new pc.Entity('Fireworks');
        entity.addComponent('render', { meshInstances: [instance], castShadows: false, receiveShadows: false });
        app.root.addChild(entity);

        // each burst's light on the village and the snow
        this.flash = new pc.Entity('Fireworks flash');
        this.flash.addComponent('light', {
            type: 'omni', color: new pc.Color(1, 0.8, 0.6), intensity: 0, range: 700,
            falloffMode: pc.LIGHTFALLOFF_LINEAR, castShadows: false
        });
        this.flash.enabled = false;
        app.root.addChild(this.flash);
    }

    get showing(): boolean {
        return this.showLeft > 0 || this.alive > 0;
    }

    // A show of `seconds` from the launch site (x, y, z on the ground)
    show(x: number, y: number, z: number, seconds: number) {
        this.site.set(x, y, z);
        this.showLeft = this.showLength = seconds;
        this.launchIn = 0.5;
    }

    stop() {
        this.showLeft = 0;
    }

    update(dt: number) {
        dt = Math.min(dt, 0.05);
        // launching: a rocket every few seconds at first, then faster,
        // then the finale (a dozen together)
        if (this.showLeft > 0) {
            this.showLeft -= dt;
            this.launchIn -= dt;
            if (this.launchIn <= 0) {
                const done = 1 - this.showLeft / this.showLength;
                const finale = this.showLeft < Math.min(12, this.showLength * 0.2);
                const salvo = finale ? 3 + Math.floor(Math.random() * 3) : Math.random() < 0.25 + done * 0.3 ? 2 : 1;
                for (let i = 0; i < salvo; i++) this.launch();
                this.launchIn = finale ? 0.35 + Math.random() * 0.3 : (2.4 - done * 1.4) * (0.6 + Math.random() * 0.8);
            }
        }
        if (this.flashLevel > 0) {
            this.flashLevel = Math.max(0, this.flashLevel - dt * 3);
            this.flash.light!.intensity = this.flashLevel * 1.4;
            this.flash.enabled = this.flashLevel > 0.01;
        }
        if (this.alive === 0 && this.showLeft <= 0) return;
        this.step(dt);
        this.draw();
    }

    // ---------- ROCKETS AND BURSTS ----------

    private launch() {
        const i = this.add();
        if (i < 0) return;
        const a = Math.random() * Math.PI * 2, d = Math.random() * 35;
        this.x[i] = this.site.x + Math.cos(a) * d;
        this.y[i] = this.site.y + 1;
        this.z[i] = this.site.z + Math.sin(a) * d;
        // (up 160 to 260 m, leaning a little)
        const up = 60 + Math.random() * 14;
        this.vx[i] = (Math.random() - 0.5) * 8;
        this.vy[i] = up;
        this.vz[i] = (Math.random() - 0.5) * 8;
        this.r[i] = 1; this.g[i] = 0.75; this.b[i] = 0.45;
        this.size[i] = 1.4;
        this.life[i] = 8;
        this.kind[i] = 'rocket';
        const pick = Math.random();
        const colour = COLOURS[Math.floor(Math.random() * COLOURS.length)];
        this.shell[i] = pick < 0.45 ? { kind: 'peony', colour, second: Math.random() < 0.35 ? COLOURS[Math.floor(Math.random() * COLOURS.length)] : undefined, size: 1 }
            : pick < 0.65 ? { kind: 'willow', colour: GOLD, size: 1.1 }
            : pick < 0.82 ? { kind: 'ring', colour, size: 0.9 }
            : { kind: 'crackle', colour: [1, 1, 0.92], size: 0.9 };
        this.sound(this.x[i], this.y[i], this.z[i], 'launch');
    }

    private burst(i: number) {
        const shell = this.shell[i]!;
        const x = this.x[i], y = this.y[i], z = this.z[i];
        const count = shell.kind === 'ring' ? 90 : shell.kind === 'willow' ? 140 : 170;
        // (a burst some 80 to 120 m across, as a big shell's is)
        const speed = (shell.kind === 'willow' ? 40 : 52) * shell.size * (0.85 + Math.random() * 0.3);
        // a ring: in a tilted plane
        const tilt = Math.random() * Math.PI, turn = Math.random() * Math.PI * 2;
        for (let n = 0; n < count; n++) {
            const j = this.add();
            if (j < 0) break;
            let dx: number, dy: number, dz: number;
            if (shell.kind === 'ring') {
                const a = n / count * Math.PI * 2;
                const cx = Math.cos(a), cy = Math.sin(a);
                // (turned: tilted about x, then about y)
                const ry = cy * Math.cos(tilt), rz = cy * Math.sin(tilt);
                dx = cx * Math.cos(turn) + rz * Math.sin(turn); dy = ry; dz = -cx * Math.sin(turn) + rz * Math.cos(turn);
            } else {
                // even over a sphere
                const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
                dx = s * Math.cos(a); dy = u; dz = s * Math.sin(a);
            }
            const k = shell.kind === 'ring' ? 1 : 0.8 + Math.random() * 0.25;
            this.x[j] = x; this.y[j] = y; this.z[j] = z;
            this.vx[j] = this.vx[i] * 0.3 + dx * speed * k;
            this.vy[j] = this.vy[i] * 0.3 + dy * speed * k;
            this.vz[j] = this.vz[i] * 0.3 + dz * speed * k;
            const c = shell.second && n % 2 ? shell.second : shell.colour;
            this.r[j] = c[0]; this.g[j] = c[1]; this.b[j] = c[2];
            this.kind[j] = shell.kind === 'willow' ? 'willow' : shell.kind === 'crackle' ? 'crackle' : 'spark';
            this.life[j] = shell.kind === 'willow' ? 3.6 + Math.random() * 1.2 : 1.8 + Math.random() * 0.8;
            this.size[j] = shell.kind === 'willow' ? 3.2 : 3.8;
            this.shell[j] = null;
        }
        this.flash.setPosition(x, y, z);
        this.flash.light!.color = new pc.Color(0.55 + shell.colour[0] * 0.45, 0.55 + shell.colour[1] * 0.45, 0.55 + shell.colour[2] * 0.45);
        this.flashLevel = 1;
        this.flash.enabled = true;
        this.sound(x, y, z, shell.kind === 'crackle' ? 'crackle' : 'boom');
    }

    // a free spark (or -1: all in use)
    private add(): number {
        for (let tries = 0; tries < MAX; tries++) {
            const i = this.next;
            this.next = (this.next + 1) % MAX;
            if (this.life[i] < 0) { this.age[i] = 0; this.alive++; return i; }
        }
        return -1;
    }

    private step(dt: number) {
        for (let i = 0; i < MAX; i++) {
            if (this.life[i] < 0) continue;
            this.age[i] += dt;
            const kind = this.kind[i];
            if (kind === 'rocket') {
                this.vy[i] -= GRAVITY * dt;
                // a trail of little gold sparks behind it
                const t = this.add();
                if (t >= 0) {
                    this.x[t] = this.x[i]; this.y[t] = this.y[i]; this.z[t] = this.z[i];
                    this.vx[t] = (Math.random() - 0.5) * 2; this.vy[t] = -2 - Math.random() * 2; this.vz[t] = (Math.random() - 0.5) * 2;
                    this.r[t] = 1; this.g[t] = 0.6; this.b[t] = 0.25;
                    this.kind[t] = 'trail'; this.life[t] = 0.5 + Math.random() * 0.3; this.size[t] = 1.4; this.shell[t] = null;
                }
                // bursting at the top
                if (this.vy[i] < 6) {
                    this.burst(i);
                    this.life[i] = -1; this.alive--;
                    continue;
                }
            } else {
                // air drag (willows hang longer, falling slowly)
                const drag = kind === 'willow' ? 1.6 : kind === 'trail' ? 3 : 1.1;
                const k = Math.exp(-drag * dt);
                this.vx[i] *= k; this.vy[i] *= k; this.vz[i] *= k;
                this.vy[i] -= GRAVITY * (kind === 'willow' ? 0.35 : 0.5) * dt;
            }
            this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.z[i] += this.vz[i] * dt;
            if (this.age[i] >= this.life[i]) { this.life[i] = -1; this.alive--; }
        }
    }

    // ---------- DRAWING ----------

    private draw() {
        const cam = cameraEntity.getPosition();
        const right = cameraEntity.right, up = cameraEntity.up;
        const p = this.positions, c = this.colours;
        for (let i = 0; i < MAX; i++) {
            const o = i * 12, oc = i * 16;
            if (this.life[i] < 0) {
                // (dead: no size, nothing drawn)
                for (let k = 0; k < 12; k++) p[o + k] = 0;
                continue;
            }
            const t = this.age[i] / this.life[i];
            let bright = this.kind[i] === 'rocket' ? 1 : Math.pow(1 - t, this.kind[i] === 'willow' ? 1.2 : 1.8);
            // crackles flicker white at the end
            if (this.kind[i] === 'crackle') bright *= t > 0.5 ? (Math.random() < 0.5 ? 1.6 : 0.1) : 0.8;
            // (bigger far away, so a burst still reads from across the valley)
            const d = Math.hypot(this.x[i] - cam.x, this.y[i] - cam.y, this.z[i] - cam.z);
            const s = this.size[i] * (0.6 + d / 600) * (this.kind[i] === 'willow' ? 1 : 0.6 + 0.4 * (1 - t));
            const rx = right.x * s, ry = right.y * s, rz = right.z * s;
            const ux = up.x * s, uy = up.y * s, uz = up.z * s;
            const x = this.x[i], y = this.y[i], z = this.z[i];
            p[o] = x - rx - ux; p[o + 1] = y - ry - uy; p[o + 2] = z - rz - uz;
            p[o + 3] = x + rx - ux; p[o + 4] = y + ry - uy; p[o + 5] = z + rz - uz;
            p[o + 6] = x + rx + ux; p[o + 7] = y + ry + uy; p[o + 8] = z + rz + uz;
            p[o + 9] = x - rx + ux; p[o + 10] = y - ry + uy; p[o + 11] = z - rz + uz;
            const R = Math.min(255, this.r[i] * bright * 255), G = Math.min(255, this.g[i] * bright * 255), B = Math.min(255, this.b[i] * bright * 255);
            for (let k = 0; k < 4; k++) { c[oc + k * 4] = R; c[oc + k * 4 + 1] = G; c[oc + k * 4 + 2] = B; c[oc + k * 4 + 3] = 255; }
        }
        this.mesh.setPositions(this.positions);
        this.mesh.setColors32(this.colours);
        this.mesh.update(pc.PRIMITIVE_TRIANGLES, false);
    }

    // ---------- SOUND ----------

    // a launch's thump, a burst's boom, or a crackle; heard after the
    // time sound takes to come that far, quieter far away
    private sound(x: number, y: number, z: number, what: 'launch' | 'boom' | 'crackle') {
        const ctx = soundSystem();
        if (!ctx) return;
        const cam = cameraEntity.getPosition();
        const d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
        const at = ctx.currentTime + d / SPEED_OF_SOUND;
        const loud = Math.min(1, 220 / Math.max(60, d));
        if (what === 'launch') { this.noise(at, 0.18, 900, 0.05 * loud); return; }
        this.noise(at, 1.6, 160 + Math.random() * 80, 0.5 * loud);
        this.noise(at, 0.25, 1200, 0.12 * loud);
        if (what === 'crackle') for (let n = 0; n < 18; n++) this.noise(at + 0.9 + Math.random() * 1.1, 0.04, 3000 + Math.random() * 2000, 0.06 * loud);
    }

    private noise(at: number, length: number, frequency: number, volume: number) {
        const ctx = soundSystem();
        if (!ctx) return;
        const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = frequency;
        const gain = ctx.createGain();
        gain.gain.value = volume;
        src.connect(filter).connect(gain).connect(soundOutput());
        src.start(at);
    }
}

// a soft round glow, bright in the middle
function sparkTexture(): pc.Texture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const texture = new pc.Texture(app.graphicsDevice, { width: size, height: size, mipmaps: true, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR });
    texture.setSource(canvas);
    return texture;
}
