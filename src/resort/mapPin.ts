import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { player } from '../player';
import { showTrick } from '../hud';
import type { ResortGround } from './resortGround.ts';
import type { Directions } from './directions.ts';

// --------------------------------------------------
// YOUR PIN
// Any point on the piste map can be pinned (resortMap.ts: right-click,
// or click open ground; right-click the pin itself to take it away).
// Until you get there it shows you the way: a tall column of light over
// the spot, an arrow with the distance at the top of the screen, and a
// dot on the mini map (on its rim while it's further off). On skis or on
// foot it also tells you the way, by lifts and pistes, step by step
// (directions.ts). In your helicopter, G flies you to it (resortHeli.ts).
// Kept in the browser, so it's still there next time.
// --------------------------------------------------

export interface Pin { x: number; z: number; label: string }

const SAVE_KEY = 'alpine-pin';
const THERE = 25;                   // metres: you've reached it

export class MapPin {
    private readonly ground: ResortGround;
    private readonly directions: Directions;
    private pin: Pin | null = null;
    private y = 0;
    private readonly column: pc.Entity;
    private readonly columnMaterial: pc.StandardMaterial;
    private readonly hud: HTMLDivElement;
    private shownHud = '';

    constructor(ground: ResortGround, directions: Directions) {
        this.ground = ground;
        this.directions = directions;
        // (see-through, but not just added light: that wouldn't show on snow)
        const m = this.columnMaterial = new pc.StandardMaterial();
        m.useLighting = false;
        m.useFog = false;
        m.diffuse = new pc.Color(0, 0, 0);
        m.emissive = new pc.Color(0.95, 0.1, 0.36);
        m.blendType = pc.BLEND_NORMAL;
        m.opacityVertexColor = true;
        m.opacityVertexColorChannel = 'a';
        m.depthWrite = false;
        m.cull = pc.CULLFACE_NONE;
        m.update();
        this.column = new pc.Entity('Your pin');
        this.column.addComponent('render', { meshInstances: [new pc.MeshInstance(columnMesh(), m)], castShadows: false, receiveShadows: false });
        this.column.enabled = false;
        app.root.addChild(this.column);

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
        this.column.enabled = show;
        if (!pin || !show) { this.setHud(''); return; }
        const dx = pin.x - player.x, dz = pin.z - player.z, d = Math.hypot(dx, dz);
        if (d < THERE && Math.abs(player.y - this.y) < 25 && !player.inHeli && !player.riding && !player.airborne && !player.gliding && !player.wingsuit) {
            showTrick(`YOU'RE AT YOUR PIN${pin.label ? ` · ${pin.label.toUpperCase()}` : ''}`, 3);
            this.set(null);
            return;
        }
        // the column: always facing you, wider and taller far away, so it
        // can be seen from across the valley; fainter when you're close
        this.y = this.ground.surfaceHeight(pin.x, pin.z);
        const away = Math.hypot(d, player.y - this.y);
        const eye = cameraEntity.getPosition();
        this.column.setPosition(pin.x, this.y - 2, pin.z);
        this.column.setEulerAngles(0, Math.atan2(eye.x - pin.x, eye.z - pin.z) * 180 / Math.PI, 0);
        // (its top always well above you, also when the pin is far below)
        const tall = Math.max(140, player.y - this.y + 60 + away * 0.2);
        this.column.setLocalScale(Math.max(1.6, away * 0.007), tall, 1);
        const strength = Math.min(1, 0.45 + d / 500);
        if (Math.abs(strength - this.columnMaterial.opacity) > 0.01) {
            this.columnMaterial.opacity = strength;
            this.columnMaterial.update();
        }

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

// A strip 1 m wide and 1 m high, standing up: solid along its middle,
// soft at its sides, fading away towards the top
function columnMesh(): pc.Mesh {
    const across: [number, number][] = [[-0.5, 0], [-0.2, 0.75], [0, 1], [0.2, 0.75], [0.5, 0]];
    const up: [number, number][] = [[0, 0.9], [0.45, 0.9], [0.8, 0.45], [1, 0]];
    const positions: number[] = [], normals: number[] = [], colours: number[] = [], indices: number[] = [];
    for (const [y, a] of up) for (const [x, b] of across) {
        positions.push(x, y, 0);
        normals.push(0, 0, 1);
        colours.push(255, 255, 255, Math.round(a * b * 255));
    }
    const wide = across.length;
    for (let r = 0; r < up.length - 1; r++) for (let c = 0; c < wide - 1; c++) {
        const i = r * wide + c;
        indices.push(i, i + 1, i + wide, i + 1, i + wide + 1, i + wide);
    }
    const mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setColors32(colours);
    mesh.setIndices(indices);
    mesh.update();
    return mesh;
}
