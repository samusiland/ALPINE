import * as pc from 'playcanvas';
import { app, cameraEntity } from './engine';
import { player } from './player';
import { pelvisJoint } from './skier';
import { MeshBuilder } from './meshBuilder';
import { soundSystem, soundOutput } from './audio';

// --------------------------------------------------
// THE ROCKET (a hidden extra: B)
//
// A small rocket strapped to the skier's backside. While it burns: a
// flickering flame out of the nozzle, an orange glow on the snow and the
// skier, a trail of smoke left hanging in the air and a deep roar. The
// flight itself (thrust, drag, landing) is in player.ts.
// --------------------------------------------------

const SMOKE_PUFFS = 140;
// a plane lies flat (facing up): stood up to face the camera
const FLAT_TO_UPRIGHT = new pc.Quat().setFromEulerAngles(90, 0, 0);
const SMOKE_LIFE = 4;           // seconds a puff hangs in the air

interface Puff {
    entity: pc.Entity;
    material: pc.StandardMaterial;
    age: number;
    size: number;
    vx: number; vy: number; vz: number;
}

class Rocket {
    private body: pc.Entity;
    private flame: pc.Entity;
    private core: pc.Entity;
    private light: pc.Entity;
    private nozzle: pc.Entity;
    private puffs: Puff[] = [];
    private nextPuff = 0;
    private puffTimer = 0;
    private time = 0;
    private shown = 0;                  // stays on a moment after landing
    private roar: GainNode | null = null;
    private roarStarted = false;
    private readonly pos = new pc.Vec3();
    private readonly lastPos = new pc.Vec3();
    private wasBurning = false;
    private readonly faceCamera = new pc.Quat();

    constructor() {
        const device = app.graphicsDevice;

        // Body: a white tube with a red nose cone and fins, strapped across
        // the hips (behind the skier: -z in the model)
        const b = new MeshBuilder();
        const white: [number, number, number] = [228, 228, 224];
        const red: [number, number, number] = [196, 32, 28];
        const dark: [number, number, number] = [52, 52, 56];
        b.addCylinder(0, -0.22, 0, 0.085, 0.62, 14, white);
        b.addCone(0, 0.4, 0, 0.085, 0.24, 14, red, red);
        b.addCylinder(0, -0.06, 0, 0.088, 0.05, 14, red);                // a red band
        b.addCylinder(0, -0.3, 0, 0.055, 0.08, 12, dark);                 // the nozzle
        for (let k = 0; k < 4; k++) {                                     // 4 fins
            const a = k / 4 * Math.PI * 2 + Math.PI / 4;
            const c = Math.cos(a), s = Math.sin(a);
            b.addBeam([c * 0.09, -0.2, s * 0.09], [c * 0.17, -0.26, s * 0.17], 0.012, red, 4);
            b.addBeam([c * 0.09, -0.04, s * 0.09], [c * 0.17, -0.26, s * 0.17], 0.012, red, 4);
        }
        // two straps round the waist
        for (const y of [0.0, 0.2]) {
            b.addBeam([-0.2, y, 0.22], [0, y, -0.06], 0.012, dark, 5);
            b.addBeam([0.2, y, 0.22], [0, y, -0.06], 0.012, dark, 5);
        }
        const metal = new pc.StandardMaterial();
        metal.diffuseVertexColor = true;
        metal.specular = new pc.Color(0.5, 0.5, 0.5);
        metal.gloss = 0.75;
        metal.update();
        this.body = new pc.Entity('Rocket');
        this.body.addComponent('render', {
            meshInstances: [new pc.MeshInstance(b.toMesh(device), metal)],
            castShadows: true
        });
        // behind the hips, tilted a little back
        this.body.setLocalPosition(0, 0.12, -0.24);
        this.body.setLocalEulerAngles(-8, 0, 0);
        this.body.enabled = false;
        pelvisJoint().addChild(this.body);

        // The flame: two cones pointing down out of the nozzle, glowing
        this.flame = this.flameCone(0.08, 1.4, new pc.Color(1, 0.45, 0.08), 0.75);
        this.core = this.flameCone(0.04, 0.6, new pc.Color(1, 0.92, 0.6), 0.95);
        this.nozzle = new pc.Entity('Nozzle');
        this.nozzle.setLocalPosition(0, -0.3, 0);
        this.body.addChild(this.nozzle);
        this.nozzle.addChild(this.flame);
        this.nozzle.addChild(this.core);

        // Its glow on everything around
        this.light = new pc.Entity('Rocket Glow');
        this.light.addComponent('light', {
            type: 'omni',
            color: new pc.Color(1, 0.55, 0.2),
            intensity: 0,
            range: 14,
            castShadows: false
        });
        this.nozzle.addChild(this.light);
        this.light.setLocalPosition(0, -0.4, 0);

        // Smoke: soft round puffs (a blurred dot that always faces the
        // camera) that grow, drift and fade
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const g = canvas.getContext('2d')!;
        const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(0.45, 'rgba(255,255,255,0.55)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, 64, 64);
        const soft = new pc.Texture(app.graphicsDevice, { width: 64, height: 64, mipmaps: true });
        soft.setSource(canvas);
        for (let i = 0; i < SMOKE_PUFFS; i++) {
            const material = new pc.StandardMaterial();
            material.diffuse = new pc.Color(0.62, 0.61, 0.6);
            material.emissive = new pc.Color(0.12, 0.12, 0.12);
            material.opacityMap = soft;
            material.opacityMapChannel = 'a';
            material.blendType = pc.BLEND_NORMAL;
            material.opacity = 0;
            material.depthWrite = false;
            material.cull = pc.CULLFACE_NONE;
            material.update();
            const entity = new pc.Entity('Rocket Smoke');
            entity.addComponent('render', { type: 'plane', material, castShadows: false });
            entity.enabled = false;
            app.root.addChild(entity);
            this.puffs.push({ entity, material, age: SMOKE_LIFE, size: 1, vx: 0, vy: 0, vz: 0 });
        }
    }

    private flameCone(radius: number, length: number, color: pc.Color, opacity: number): pc.Entity {
        const b = new MeshBuilder();
        const c: [number, number, number] = [255, 255, 255];
        b.addCone(0, 0, 0, radius, -length, 12, c, c);
        const material = new pc.StandardMaterial();
        material.diffuse = new pc.Color(0, 0, 0);
        material.emissive = color;
        material.emissiveIntensity = 3;
        material.blendType = pc.BLEND_ADDITIVE;
        material.opacity = opacity;
        material.depthWrite = false;
        material.cull = pc.CULLFACE_NONE;
        material.useLighting = false;
        material.update();
        const entity = new pc.Entity('Flame');
        entity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)],
            castShadows: false
        });
        return entity;
    }

    update(dt: number) {
        this.time += dt;
        const burning = player.rocketBurn > 0;

        // the rocket rides along for the whole flight, and a moment after
        if (player.rocketFlight) this.shown = 1.5;
        else this.shown = Math.max(0, this.shown - dt);
        this.body.enabled = this.shown > 0;

        // the flame flickers
        this.flame.enabled = burning;
        this.core.enabled = burning;
        if (burning) {
            const t = this.time;
            const flicker = 0.8 + 0.2 * Math.sin(t * 61) * Math.sin(t * 37 + 1) + 0.15 * Math.random();
            this.flame.setLocalScale(1 + 0.15 * Math.sin(t * 43), flicker, 1 + 0.15 * Math.cos(t * 51));
            this.core.setLocalScale(1, 0.8 + 0.3 * Math.random(), 1);
            this.light.light!.intensity = 4 * flicker;
        } else {
            this.light.light!.intensity = 0;
        }

        // smoke out of the nozzle, left hanging in the air behind you
        // (spread along the path since the last frame, so it's a trail)
        this.nozzle.getWorldTransform().transformPoint(pc.Vec3.ZERO, this.pos);
        if (burning) {
            if (!this.wasBurning) this.lastPos.copy(this.pos);
            this.puffTimer -= dt;
            const count = Math.min(8, Math.max(0, Math.ceil(-this.puffTimer / 0.03)));
            this.puffTimer += count * 0.03;
            for (let k = 1; k <= count; k++) {
                const f = k / count;
                const p = this.puffs[this.nextPuff];
                this.nextPuff = (this.nextPuff + 1) % SMOKE_PUFFS;
                p.age = (1 - f) * dt;
                p.size = 0.7 + Math.random() * 0.5;
                p.vx = (Math.random() - 0.5) * 1.5;
                p.vy = -4 - Math.random() * 2;       // blown down out of the nozzle
                p.vz = (Math.random() - 0.5) * 1.5;
                p.entity.setPosition(
                    this.lastPos.x + (this.pos.x - this.lastPos.x) * f,
                    this.lastPos.y + (this.pos.y - this.lastPos.y) * f - 0.8,
                    this.lastPos.z + (this.pos.z - this.lastPos.z) * f);
                p.entity.enabled = true;
            }
        }
        this.wasBurning = burning;
        this.lastPos.copy(this.pos);
        const camera = cameraEntity.getRotation();
        this.faceCamera.mul2(camera, FLAT_TO_UPRIGHT);
        for (const p of this.puffs) {
            if (!p.entity.enabled) continue;
            p.age += dt;
            if (p.age >= SMOKE_LIFE) {
                p.entity.enabled = false;
                continue;
            }
            const slow = Math.exp(-2.5 * dt);
            p.vx *= slow; p.vy = p.vy * slow + 0.25 * dt; p.vz *= slow;
            const at = p.entity.getPosition();
            p.entity.setPosition(at.x + p.vx * dt, at.y + p.vy * dt, at.z + p.vz * dt);
            const f = p.age / SMOKE_LIFE;
            const s = p.size * (1 + 9 * Math.sqrt(f));
            p.entity.setLocalScale(s, s, s);
            p.entity.setRotation(this.faceCamera);
            p.material.opacity = 0.8 * (1 - f) * Math.min(1, p.age * 8);
            p.material.update();
        }

        this.updateSound(burning);
    }

    // A deep roar: noise through a low filter, loud while burning
    private updateSound(burning: boolean) {
        const ctx = soundSystem();
        if (!ctx) return;
        if (!this.roarStarted) {
            this.roarStarted = true;
            const length = 2;
            const buffer = ctx.createBuffer(1, ctx.sampleRate * length, ctx.sampleRate);
            const data = buffer.getChannelData(0);
            let last = 0;
            for (let i = 0; i < data.length; i++) {
                last = last * 0.6 + (Math.random() * 2 - 1) * 0.4;   // rumbly noise
                data[i] = last;
            }
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.loop = true;
            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = 900;
            this.roar = ctx.createGain();
            this.roar.gain.value = 0;
            source.connect(filter).connect(this.roar).connect(soundOutput());
            source.start();
        }
        const target = burning ? 0.9 : 0;
        this.roar!.gain.setTargetAtTime(target, ctx.currentTime, burning ? 0.05 : 0.4);
    }
}

let rocket: Rocket | null = null;

export function updateRocket(dt: number) {
    rocket ??= new Rocket();
    rocket.update(dt);
}
