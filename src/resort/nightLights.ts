import * as pc from 'playcanvas';
import { app, lighting } from '../engine';

// --------------------------------------------------
// LIGHTS AFTER DARK
// As the sun goes down the village lights up: windows glow (lamps in
// the rooms), shop fronts and signs brighten, the street lanterns come
// on and throw warm pools of light on the snow around them.
//
// Glowing surfaces (windows, lanterns, signs) are cheap: they only
// change brightness. Real light falling on the snow costs more, so only
// the lanterns nearest the camera get one (a small pool, moved to
// whichever lanterns are close).
// --------------------------------------------------

const LAMP_LIGHTS = 18;          // real lights at once
const LAMP_REACH = 260;          // metres from the camera
const LAMP_RANGE = 18;           // metres each lantern lights (onto the house walls too)
const LAMP_COLOR = new pc.Color(1, 0.72, 0.42);
const LAMP_INTENSITY = 0.95;

const glowing: { material: pc.StandardMaterial; day: number; night: number }[] = [];
let shown = -1;

// A material that glows more after dark (its emissiveIntensity by day and by night)
export function glowsAtNight(material: pc.StandardMaterial, day: number, night: number) {
    glowing.push({ material, day, night });
    material.emissiveIntensity = shown < 0 ? day : day + (night - day) * shown;
}

// How far the lights are on: 0 by day .. 1 after dusk (daylight.ts)
export function setNightLights(on: number) {
    if (Math.abs(on - shown) < 0.01 && !(on === 0 && shown !== 0) && !(on === 1 && shown !== 1)) return;
    shown = on;
    for (const g of glowing) {
        g.material.emissiveIntensity = g.day + (g.night - g.day) * on;
        g.material.update();
    }
    lampPool?.setOn(on);
}

export function nightLightsOn(): number {
    return Math.max(0, shown);
}

// ---------- THE LANTERNS' LIGHT ON THE SNOW ----------

class LampPool {
    private readonly lights: pc.Entity[] = [];
    private readonly lamps: [number, number, number][];
    private on = 0;
    private wait = 0;

    constructor(lamps: [number, number, number][]) {
        this.lamps = lamps;
        for (let i = 0; i < LAMP_LIGHTS; i++) {
            const e = new pc.Entity('Street lamp light');
            e.addComponent('light', {
                type: 'omni',
                color: LAMP_COLOR,
                intensity: 0,
                range: LAMP_RANGE,
                falloffMode: pc.LIGHTFALLOFF_LINEAR,
                castShadows: false
            });
            e.enabled = false;
            app.root.addChild(e);
            this.lights.push(e);
        }
    }

    setOn(on: number) {
        this.on = on;
        for (const e of this.lights) e.light!.intensity = LAMP_INTENSITY * on;
    }

    // Every half second: the lights go to the lanterns nearest the camera
    update(dt: number, camera: pc.Vec3) {
        this.wait -= dt;
        if (this.wait > 0) return;
        this.wait = 0.5;
        if (this.on < 0.02) {
            lighting.lampNear = 0;
            for (const e of this.lights) if (e.enabled) e.enabled = false;
            return;
        }
        const near: { d: number; p: [number, number, number] }[] = [];
        for (const p of this.lamps) {
            const d = Math.hypot(p[0] - camera.x, p[2] - camera.z);
            if (d < LAMP_REACH) near.push({ d, p });
        }
        near.sort((a, b) => a.d - b.d);
        // (under a lamp the spray and flakes show up again: particleLight.ts)
        lighting.lampNear = near.length ? this.on * Math.max(0, Math.min(1, 1 - (near[0].d - 6) / 20)) : 0;
        this.lights.forEach((e, i) => {
            const lamp = near[i];
            e.enabled = !!lamp;
            if (lamp) e.setPosition(lamp.p[0], lamp.p[1], lamp.p[2]);
        });
    }
}

let lampPool: LampPool | null = null;

// The village's lanterns (where the light comes from: the glass)
export function setLampPositions(lamps: [number, number, number][]) {
    lampPool = new LampPool(lamps);
    lampPool.setOn(Math.max(0, shown));
}

export function updateLampLights(dt: number, camera: pc.Vec3) {
    lampPool?.update(dt, camera);
}
