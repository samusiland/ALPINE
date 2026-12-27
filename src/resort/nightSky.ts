import * as pc from 'playcanvas';
import { app } from '../engine';
import { moonAt, moonDirection, sunDirection, clockMinutes, clockTotal } from '../dayClock';
import { weatherAt } from '../weatherCycle';
import { player } from '../player';
import { canvasTexture } from '../liftTextures';
import { StarField } from './starField.ts';

// --------------------------------------------------
// THE NIGHT
//   THE MOON   the real moon over Zermatt (dayClock.ts moonAt): where it
//              is in the sky tonight, rising and setting behind the
//              mountains, and its phase (lit on the side towards the
//              sun, a faint glow of earthshine on the dark side). Pale
//              by day, bright at night, hidden by cloud.
//   THE STARS  thousands, and the Milky Way (starField.ts)
//   HEADLAMP   after dark a lamp on your helmet lights the snow ahead
//              (as for skiing or touring by night)
// --------------------------------------------------

const DISTANCE = 50000;             // metres away the moon's picture is drawn (behind the farthest peaks)
// degrees across: bigger than the real 0.5° at night, as the eye sees it
// low over the mountains; by day smaller and paler, as a daytime moon is
const SIZE_NIGHT = 2.0;
const SIZE_DAY = 1.0;
const TEXTURE = 256;

const HEADLAMP_RANGE = 45;
const HEADLAMP_INTENSITY = 0.5;

export class NightSky {
    private readonly moon: pc.Entity;
    private readonly halo: pc.Entity;
    private readonly material: pc.StandardMaterial;
    private readonly haloMaterial: pc.StandardMaterial;
    private readonly canvas = document.createElement('canvas');
    private readonly texture: pc.Texture;
    private drawnLit = -1;
    private drawnNight = -1;
    private readonly lamp: pc.Entity;
    private readonly basis = new pc.Mat4();
    private readonly rotation = new pc.Quat();
    private readonly x = new pc.Vec3();
    private readonly y = new pc.Vec3();
    private readonly z = new pc.Vec3();
    private readonly toSun = new pc.Vec3();
    private readonly position = new pc.Vec3();
    private readonly stars = new StarField();
    private lastUpdate = performance.now();

    constructor() {
        this.canvas.width = this.canvas.height = TEXTURE;
        this.texture = canvasTexture(this.canvas, 'Moon', true);
        this.material = this.glowing(this.texture);
        // (moonlight adds to the sky's light: laid over it instead, the
        // moon came out a grey disc darker than the daytime sky)
        this.material.blendType = pc.BLEND_ADDITIVEALPHA;
        this.material.update();
        this.moon = this.billboard('Moon', this.material);

        // the soft glow round it in the night air
        const glow = document.createElement('canvas');
        glow.width = glow.height = 128;
        const ctx = glow.getContext('2d')!;
        const gradient = ctx.createRadialGradient(64, 64, 6, 64, 64, 64);
        gradient.addColorStop(0, 'rgba(200, 214, 240, 0.55)');
        gradient.addColorStop(0.35, 'rgba(160, 180, 220, 0.16)');
        gradient.addColorStop(1, 'rgba(120, 140, 200, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 128, 128);
        this.haloMaterial = this.glowing(canvasTexture(glow, 'Moon glow', true));
        this.halo = this.billboard('Moon glow', this.haloMaterial);

        // the headlamp: a spot light ahead of you, down onto the snow
        this.lamp = new pc.Entity('Headlamp');
        this.lamp.addComponent('light', {
            type: 'spot',
            color: new pc.Color(0.92, 0.95, 1),
            intensity: HEADLAMP_INTENSITY,
            range: HEADLAMP_RANGE,
            innerConeAngle: 14,
            outerConeAngle: 40,
            castShadows: false,
            falloffMode: pc.LIGHTFALLOFF_LINEAR
        });
        this.lamp.enabled = false;
        app.root.addChild(this.lamp);
    }

    private glowing(texture: pc.Texture): pc.StandardMaterial {
        const m = new pc.StandardMaterial();
        m.diffuse = new pc.Color(0, 0, 0);
        m.emissive = new pc.Color(1, 1, 1);
        m.emissiveMap = texture;
        m.opacityMap = texture;
        m.opacityMapChannel = 'a';
        m.blendType = pc.BLEND_NORMAL;
        m.depthWrite = false;
        m.useFog = false;
        m.useLighting = false;
        m.useSkybox = false;
        m.cull = pc.CULLFACE_NONE;
        m.update();
        return m;
    }

    private billboard(name: string, material: pc.StandardMaterial): pc.Entity {
        const e = new pc.Entity(name);
        e.addComponent('render', { type: 'plane', castShadows: false, receiveShadows: false });
        e.render!.meshInstances[0].material = material;
        e.enabled = false;
        app.root.addChild(e);
        return e;
    }

    // The moon's picture for how much of it is lit: lit on the right
    // (+x, turned towards the sun when drawn), the grey seas, earthshine.
    // By day only its lit part shows, pale, with its seas faint: the dark
    // part is lost in the blue sky (drawn as a grey disc it looked like a
    // space station). Earthshine on the dark part only at night.
    private drawMoon(lit: number, night: number) {
        this.drawnLit = lit;
        this.drawnNight = night;
        const day = 1 - night;
        const ctx = this.canvas.getContext('2d')!;
        const image = ctx.createImageData(TEXTURE, TEXTURE);
        const r = TEXTURE * 0.46, c = TEXTURE / 2;
        // (the sun's direction seen from us: 0 = behind the moon (new), π = behind us (full))
        const e = Math.acos(Math.max(-1, Math.min(1, 1 - 2 * lit)));
        const lx = Math.sin(e), lz = -Math.cos(e);
        for (let py = 0; py < TEXTURE; py++) {
            for (let px = 0; px < TEXTURE; px++) {
                const nx = (px - c) / r, ny = (py - c) / r;
                const d2 = nx * nx + ny * ny;
                const i = (py * TEXTURE + px) * 4;
                if (d2 > 1) { image.data[i + 3] = 0; continue; }
                const nz = Math.sqrt(1 - d2);
                // the seas (maria): darker patches, the same every night
                const sea = maria(nx, ny) * (1 - 0.7 * day);
                const albedo = 0.78 - 0.3 * sea;
                const light = Math.max(0, nx * lx + nz * lz);
                const shade = Math.min(1, light * 2.2);
                const v = albedo * (0.04 + 0.96 * shade) * (1 - 0.15 * day) + 0.15 * day * shade;
                const edge = Math.min(1, (1 - Math.sqrt(d2)) * r * 0.6);     // (a soft rim)
                // (by day a touch of the sky's blue in it)
                image.data[i] = Math.round(255 * Math.min(1, v * (1.02 - 0.06 * day)));
                image.data[i + 1] = Math.round(255 * Math.min(1, v * (1.0 - 0.02 * day)));
                image.data[i + 2] = Math.round(255 * Math.min(1, v * (0.95 + 0.07 * day)));
                image.data[i + 3] = Math.round(255 * edge * Math.min(1, 0.25 * night + shade * 1.5));
            }
        }
        ctx.putImageData(image, 0, 0);
        this.texture.upload();
    }

    update(night: number, cameraPosition: pc.Vec3) {
        const now = performance.now(), dt = Math.min(0.1, (now - this.lastUpdate) / 1000);
        this.lastUpdate = now;
        // ----- the moon -----
        const m = moonAt(clockTotal());
        const cloudy = weatherAt() !== 'clear';
        // ----- the stars -----
        this.stars.update(dt, night, cloudy ? 0 : 1, player.indoors, cameraPosition);
        const visible = m.elevation > -1.5 && !cloudy;
        this.moon.enabled = this.halo.enabled = visible;
        if (visible) {
            // (drawn again as its phase changes, or the day turns to night)
            const nightStep = Math.round(night * 10) / 10;
            if (Math.abs(m.lit - this.drawnLit) > 0.01 || nightStep !== this.drawnNight) this.drawMoon(m.lit, nightStep);
            const [mx, my, mz] = moonDirection(clockTotal());
            const [sx, sy, sz] = sunDirection(clockMinutes());
            // facing us; its lit side (+x) turned towards the sun
            this.y.set(-mx, -my, -mz).normalize();     // (not quite unit length: it skewed the disc into an oval)
            this.toSun.set(sx, sy, sz);
            const along = this.toSun.dot(this.y);
            this.x.copy(this.toSun).sub(this.z.copy(this.y).mulScalar(along));
            if (this.x.lengthSq() < 1e-6) this.x.set(1, 0, 0);
            this.x.normalize();
            this.z.cross(this.x, this.y).normalize();
            const d = this.basis.data;
            d[0] = this.x.x; d[1] = this.x.y; d[2] = this.x.z; d[3] = 0;
            d[4] = this.y.x; d[5] = this.y.y; d[6] = this.y.z; d[7] = 0;
            d[8] = this.z.x; d[9] = this.z.y; d[10] = this.z.z; d[11] = 0;
            d[12] = 0; d[13] = 0; d[14] = 0; d[15] = 1;
            this.rotation.setFromMat4(this.basis);
            const degrees = SIZE_DAY + (SIZE_NIGHT - SIZE_DAY) * night;
            const size = 2 * DISTANCE * Math.tan(degrees / 2 * Math.PI / 180);
            this.position.set(cameraPosition.x + mx * DISTANCE, cameraPosition.y + my * DISTANCE, cameraPosition.z + mz * DISTANCE);
            this.moon.setPosition(this.position);
            this.moon.setRotation(this.rotation);
            this.moon.setLocalScale(size, 1, size);
            this.halo.setPosition(this.position.x - mx * 30, this.position.y - my * 30, this.position.z - mz * 30);
            this.halo.setRotation(this.rotation);
            this.halo.setLocalScale(size * 3.5, 1, size * 3.5);
            // (pale in the day's blue sky, bright at night)
            this.material.emissiveIntensity = 0.6 + 0.95 * night;
            this.material.opacity = 0.4 + 0.6 * night;
            this.material.update();
            this.haloMaterial.opacity = night * (0.1 + 0.4 * m.lit);
            this.haloMaterial.update();
        }

        // ----- your headlamp -----
        const dark = night > 0.55 && !player.indoors;
        this.lamp.enabled = dark;
        if (dark) {
            const h = player.heading * Math.PI / 180;
            const fx = Math.sin(h), fz = Math.cos(h);
            this.lamp.setPosition(player.x - fx * 0.1, player.y + 1.75, player.z - fz * 0.1);
            // (a spot shines down its -Y: turned to look ahead and down)
            const look = new pc.Vec3(fx, -0.22, fz).normalize();
            const axis = new pc.Vec3().cross(new pc.Vec3(0, -1, 0), look);
            const angle = Math.acos(Math.max(-1, Math.min(1, -look.y))) * 180 / Math.PI;
            if (axis.lengthSq() > 1e-8) this.rotation.setFromAxisAngle(axis.normalize(), angle);
            this.lamp.setRotation(this.rotation);
            this.lamp.light!.intensity = HEADLAMP_INTENSITY * Math.min(1, (night - 0.55) / 0.3);
        }
    }
}

// The moon's seas: a few fixed dark patches (roughly where the real
// maria are on the face we always see)
const SEAS: [number, number, number][] = [
    [-0.28, -0.32, 0.26], [0.05, -0.38, 0.2], [0.28, -0.12, 0.18], [-0.42, 0.05, 0.3],
    [0.15, 0.18, 0.16], [0.38, 0.28, 0.12], [-0.12, 0.35, 0.14], [0.52, -0.3, 0.1]
];
function maria(x: number, y: number): number {
    let v = 0;
    for (const [cx, cy, r] of SEAS) {
        const d = Math.hypot(x - cx, y - cy) / r;
        if (d < 1) v = Math.max(v, (1 - d * d) * 0.9);
    }
    // (small craters and grain)
    return Math.min(1, v + 0.12 * Math.abs(Math.sin(x * 37 + y * 23) * Math.sin(x * 19 - y * 41)));
}
