import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { showTrick } from '../hud';
import { MeshBuilder } from '../meshBuilder';
import type { ResortGround } from './resortGround.ts';
import type { Directions } from './directions.ts';

// --------------------------------------------------
// YOUR PIN
// Any point on the piste map can be pinned (resortMap.ts: right-click,
// or click open ground). Until you get there it shows you the way: a big
// pin and a thin column of light over the spot, an arrow with the
// distance at the top of the screen, and a dot on the mini map (on its
// rim while it's further off). On skis or on foot it also tells you the
// way, by lifts and pistes, step by step (directions.ts). In your helicopter, G flies you to it
// (resortHeli.ts). Kept in the browser, so it's still there next time.
// --------------------------------------------------

export interface Pin { x: number; z: number; label: string }

const SAVE_KEY = 'alpine-pin';
const THERE = 25;                   // metres: you've reached it
const COLOUR: [number, number, number] = [232, 44, 104];

export class MapPin {
    private readonly ground: ResortGround;
    private readonly directions: Directions;
    private pin: Pin | null = null;
    private y = 0;
    private readonly marker: pc.Entity;
    private readonly beam: pc.Entity;
    private readonly beamMaterial: pc.StandardMaterial;
    private readonly hud: HTMLDivElement;
    private shownHud = '';

    constructor(ground: ResortGround, directions: Directions) {
        this.ground = ground;
        this.directions = directions;
        this.marker = createPinModel('Your pin', COLOUR);
        const m = this.beamMaterial = new pc.StandardMaterial();
        m.diffuse = new pc.Color(0, 0, 0);
        m.emissive = new pc.Color(1, 0.25, 0.48);
        m.blendType = pc.BLEND_ADDITIVE;
        m.opacity = 0.4;
        m.depthWrite = false;
        m.cull = pc.CULLFACE_NONE;
        m.update();
        this.beam = new pc.Entity('Your pin\'s light');
        this.beam.addComponent('render', { type: 'cylinder', material: m, castShadows: false, receiveShadows: false });
        this.beam.enabled = false;
        app.root.addChild(this.beam);

        this.hud = document.createElement('div');
        this.hud.className = 'pin-hud';
        (document.querySelector('#topSlot') ?? document.querySelector('#hud')!).appendChild(this.hud);

        try {
            const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Pin | null;
            if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.z)) this.set({ x: saved.x, z: saved.z, label: String(saved.label ?? '') });
        } catch { /* (a broken save: no pin) */ }
    }

    get target(): Pin | null { return this.pin; }

    set(pin: Pin | null) {
        this.pin = pin;
        if (pin) this.y = this.ground.surfaceHeight(pin.x, pin.z);
        // (the way there is worked out when it's needed: update, the map)
        this.directions.aim(null);
        this.aimed = false;
        try {
            if (pin) localStorage.setItem(SAVE_KEY, JSON.stringify(pin));
            else localStorage.removeItem(SAVE_KEY);
        } catch { /* (full: just not kept) */ }
    }

    // The way there, as it is now (null: no pin)
    private aimed = false;
    way(): Directions | null {
        if (!this.pin) return null;
        if (!this.aimed) { this.aimed = true; this.directions.aim(this.pin); }
        return this.directions;
    }

    // How far it is and how much higher or lower, for people
    describe(): string {
        const pin = this.pin;
        if (!pin) return '';
        const d = Math.hypot(pin.x - player.x, pin.z - player.z), up = Math.round((this.y - player.y) / 10) * 10;
        const far = d >= 1000 ? `${(d / 1000).toFixed(1)} KM` : `${d > 100 ? Math.round(d / 10) * 10 : Math.round(d)} M`;
        return `${far} · ${Math.abs(up) < 20 ? 'SAME HEIGHT' : `${Math.abs(up).toLocaleString('en')} M ${up > 0 ? 'HIGHER' : 'LOWER'}`}`;
    }

    // (busy: a race is on, and the race's own signs are what counts)
    update(dt: number, busy: boolean) {
        const pin = this.pin;
        const show = !!pin && !busy && !player.indoors;
        this.marker.enabled = this.beam.enabled = show;
        if (!pin || !show) { this.setHud(''); return; }
        const dx = pin.x - player.x, dz = pin.z - player.z, d = Math.hypot(dx, dz);
        if (d < THERE && Math.abs(player.y - this.y) < 25 && !player.inHeli && !player.riding && !player.airborne && !player.gliding && !player.wingsuit) {
            showTrick(`YOU'RE AT YOUR PIN${pin.label ? ` · ${pin.label.toUpperCase()}` : ''}`, 3);
            this.set(null);
            return;
        }
        // the pin: small when you're near, bigger far away, so it can be
        // seen from across the valley
        this.y = this.ground.surfaceHeight(pin.x, pin.z);
        const away = Math.hypot(d, player.y - this.y);
        const size = Math.max(0.35, away / 260);
        this.marker.setPosition(pin.x, this.y + 3 + 1.5 * size, pin.z);
        this.marker.setLocalScale(size, size, size);
        this.marker.setEulerAngles(0, (performance.now() / 20) % 360, 0);
        const width = Math.max(0.8, away * 0.0025), height = Math.max(140, away * 0.12);
        this.beam.setPosition(pin.x, this.y + height / 2 - 2, pin.z);
        this.beam.setLocalScale(width, height, width);
        this.beamMaterial.opacity = Math.min(0.4, 0.08 + d / 400);
        this.beamMaterial.update();

        // the way there, unless you're flying (then it's straight to it)
        const flying = player.inHeli || player.gliding || player.wingsuit;
        const way = flying ? null : this.way();
        this.directions.update(dt);
        const steps = way?.nowHtml() ?? '';
        this.setHud(`<span class="pin-arrow">▲</span><b>YOUR PIN</b>${pin.label ? ` ${escape(pin.label.toUpperCase())}` : ''} · ${this.describe()}${steps ? ` · ${way!.minutes} MIN` : ''}${steps}`);
        // (which way, seen from where you're facing; heading 0 = +z, left is positive)
        const to = (steps && way!.ahead) || pin;
        const angle = Math.atan2(to.x - player.x, to.z - player.z) - player.heading * Math.PI / 180;
        const arrow = this.hud.querySelector<HTMLSpanElement>('.pin-arrow');
        if (arrow) arrow.style.transform = `rotate(${(-angle * 180 / Math.PI).toFixed(1)}deg)`;
    }

    private setHud(html: string) {
        if (html === this.shownHud) return;
        this.shownHud = html;
        this.hud.innerHTML = html;
        this.hud.classList.toggle('open', !!html);
    }
}

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

// A map pin standing on its tip: a ball with a white dot. Drawn without
// shading or haze, so it stands out from far away (the helicopter's
// drops and rescues have one too)
export function createPinModel(name: string, colour: [number, number, number]): pc.Entity {
    const material = new pc.StandardMaterial();
    material.useLighting = false;
    material.diffuse = new pc.Color(0, 0, 0);
    material.emissive = new pc.Color(1, 1, 1);
    material.emissiveVertexColor = true;
    material.useFog = false;
    material.update();
    const b = new MeshBuilder();
    b.addEllipsoid([0, 7, 0], [4, 4, 4], { sides: 18, stacks: 10, color: colour });
    b.addEllipsoid([0, 7, 0], [1.7, 1.7, 4.15], { sides: 12, stacks: 6, color: [255, 255, 255] });
    b.addLoft([[0.01, 0], [1.2, 2], [3.3, 5.2], [0.01, 7]].map(([r, y]) => ({ x: 0, y, z: 0, w: r, d: r })), { sides: 18, color: () => colour });
    const pin = new pc.Entity(name);
    pin.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), material)], castShadows: false });
    pin.enabled = false;
    app.root.addChild(pin);
    return pin;
}
