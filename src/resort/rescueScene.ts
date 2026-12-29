import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from '../meshBuilder';
import { player } from '../player';
import { skier } from '../skier';
import { setIndoorView, snapCamera } from '../camera';
import { setFade } from '../hud';
import { setHeliSound } from '../audio';
import { hasKit } from '../avalanche';
import { settings } from '../settings';
import { throwSnow } from '../effects/snowSpray';
import { light, standing, walking, type Dress, type Pose } from './figure.ts';
import { Body } from './people.ts';
import { createHelicopter, spinRotors, ROTOR_RADIUS, type Helicopter } from './helicopter.ts';
import { buildArm, HOIST_LOCAL } from './heliRescue.ts';
import { BAG_CORNERS, HANG, beamBetween, buildBag, buildHook, buildRescuer, crewEntity, kneeling } from './rescueCrew.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// THE RESCUE, AS A SHORT FILM
// You've dug down to somebody buried by an avalanche. Then you see it:
//   out    you get them out of the pit: on their feet with your help,
//          or (too cold to stand) pulled out by the shoulders
//   wait   wrapped in a gold rescue blanket, you beside them, as Air
//          Zermatt's helicopter comes in
//   down   the rescuer comes down on the winch
//   up     and goes back up with them
//   away   the helicopter flies them down to the valley
// If you had no transceiver and raised the alarm, you see the
// helicopter's crew do it. ENTER or X skips.
// --------------------------------------------------

export type Found = 'well' | 'cold' | 'critical' | 'alarm';
export interface SceneOf {
    pit: { x: number; z: number };          // where they were buried
    you: { x: number; z: number };          // where you stand
    how: Found;
    who: Dress;                             // them
    title: string; line: string;            // the caption
    onDone: () => void;
}

type Shot = 'out' | 'wait' | 'down' | 'up' | 'away';
const LENGTH: Record<Shot, number> = { out: 6.6, wait: 5.2, down: 3.6, up: 5.4, away: 5.6 };
const FADE = 0.45;
const HOVER = 13;                   // metres the hoist hangs above them
const OUT_AT = 1.9;                 // metres from the pit's middle to where they wait
const GOLD: RGB = [255, 190, 92];
const RED_WHITE = { body: '#c4161c', stripe: '#f2f2f2' };

const rad = (degrees: number) => degrees * Math.PI / 180;
const smooth = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k); };
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export class RescueScene {
    private readonly ground: ResortGround;
    private readonly macro: MacroMaps;
    private readonly card: HTMLDivElement;
    private readonly bars: HTMLDivElement;
    private of: SceneOf | null = null;
    private phase: 'idle' | 'fadeOut' | 'show' | 'fadeBack' | 'fadeIn' = 'idle';
    private time = 0;
    private shots: Shot[] = [];
    private shot = 0;
    private hold = { x: 0, z: 0, heading: 0 };
    // the ways: from the pit to you (a), across it (s), and down the slope (d)
    private a = { x: 0, z: 1 };
    private s = { x: 1, z: 0 };
    private d = { x: 0, z: 1 };
    private spot = { x: 0, z: 0 };              // where they wait
    // who and what is in it
    private you: Body | null = null;
    private them: Body | null = null;
    private kit: Record<'hang' | 'kneel' | 'bag' | 'hook' | 'cable' | 'blanket' | 'seat' | 's0' | 's1' | 's2' | 's3', pc.Entity> | null = null;
    private heli: Helicopter | null = null;     // (kept: made the first time)
    private readonly rotors = { angle: 0, tail: 0 };
    private readonly foil: pc.StandardMaterial;
    // the camera, worked out once a shot so that nothing is in the way
    private readonly from = new pc.Vec3();
    private readonly side = new pc.Vec3();
    private readonly look = new pc.Vec3();

    constructor(ground: ResortGround, macro: MacroMaps) {
        this.ground = ground;
        this.macro = macro;
        const hud = document.querySelector('#hud')!;
        this.bars = document.createElement('div');
        this.bars.className = 'scene-bars';
        this.card = document.createElement('div');
        this.card.className = 'scene-card';
        hud.append(this.bars, this.card);
        // the blanket: thin crinkled gold foil
        this.foil = new pc.StandardMaterial();
        this.foil.diffuseVertexColor = true;
        this.foil.useMetalness = true;
        this.foil.metalness = 0.7;
        this.foil.gloss = 0.86;
        this.foil.cull = pc.CULLFACE_NONE;
        this.foil.update();
    }

    get active(): boolean {
        return this.phase !== 'idle';
    }

    start(of: SceneOf) {
        this.stop();
        this.of = of;
        this.hold = { x: player.x, z: player.z, heading: player.heading };
        const dx = of.you.x - of.pit.x, dz = of.you.z - of.pit.z, l = Math.hypot(dx, dz);
        this.a = l > 0.05 ? { x: dx / l, z: dz / l } : { x: 0, z: 1 };
        this.s = { x: this.a.z, z: -this.a.x };
        const g = this.ground, e = 12;
        const gx = g.snowHeight(of.pit.x - e, of.pit.z) - g.snowHeight(of.pit.x + e, of.pit.z);
        const gz = g.snowHeight(of.pit.x, of.pit.z - e) - g.snowHeight(of.pit.x, of.pit.z + e), gl = Math.hypot(gx, gz) || 1;
        this.d = { x: gx / gl, z: gz / gl };
        const far = of.how === 'alarm' ? 0 : OUT_AT;
        this.spot = { x: of.pit.x + this.a.x * far, z: of.pit.z + this.a.z * far };
        this.shots = of.how === 'alarm' ? ['wait', 'down', 'up', 'away'] : ['out', 'wait', 'down', 'up', 'away'];
        this.card.innerHTML = '';
        for (const [name, text] of [['scene-title', of.title], ['scene-line', of.line], ['scene-keys', 'ENTER SKIP']]) {
            const row = document.createElement('div');
            row.className = name;
            row.textContent = text;
            this.card.appendChild(row);
        }
        this.phase = 'fadeOut';
        this.time = 0;
    }

    skip() {
        if (this.phase === 'fadeOut') this.end();
        else if (this.phase === 'show') { this.phase = 'fadeBack'; this.time = 0; }
    }

    update(dt: number) {
        if (this.phase === 'idle') return;
        this.time += dt;
        // (meanwhile you stand still where you are)
        player.x = this.hold.x;
        player.z = this.hold.z;
        player.heading = this.hold.heading;
        player.speed = 0;
        if (this.phase === 'fadeOut') {
            setFade(this.time / FADE);
            if (this.time < FADE) return;
            setFade(1);
            this.build();
            this.phase = 'show';
            this.time = 0;
            this.shot = 0;
            this.cut();
        }
        if (this.phase === 'show') {
            const name = this.shots[this.shot], last = this.shot === this.shots.length - 1;
            // (a quick dip to black between the pictures)
            const left = LENGTH[name] - this.time;
            setFade(Math.max(1 - this.time / 0.25, last ? 0 : 1 - left / 0.2));
            this.play(name, this.time, dt);
            // (how it ended, over the last picture)
            if (last && this.time > 0.7) this.card.classList.add('open');
            if (left > 0) return;
            this.time = 0;
            if (last) this.phase = 'fadeBack';
            else { this.shot++; this.cut(); this.play(this.shots[this.shot], 0, 0); }
            return;
        }
        if (this.phase === 'fadeBack') {
            setFade(this.time / FADE);
            this.play(this.shots[this.shot], LENGTH[this.shots[this.shot]] + this.time, dt);
            if (this.time < FADE) return;
            setFade(1);
            this.takeDown();
            this.phase = 'fadeIn';
            this.time = 0;
            return;
        }
        setFade(1 - this.time / FADE);
        if (this.time >= FADE) this.end();
    }

    stop() {
        if (this.phase === 'idle') return;
        this.takeDown();
        setFade(0);
        this.phase = 'idle';
        this.of = null;
    }

    private end() {
        const done = this.of?.onDone;
        this.stop();
        done?.();
    }

    // ---------- PUTTING IT UP ----------

    private build() {
        const of = this.of!, o = settings.outfit;
        const hex = (c: string): RGB => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
        if (of.how !== 'alarm') {
            this.you = new Body({
                jacket: hex(o.jacket), pants: hex(o.pants), fit: 1, hat: 'helmet', hatColor: hex(o.helmet), eyes: 'goggles', lens: hex(o.goggles), covered: true,
                skin: [205, 152, 122], hair: [52, 36, 26], hairCut: 'short', gloves: hex(o.gloves), feet: 'boots', poles: false, pack: hasKit() ? [52, 58, 70] : undefined
            }, { name: 'stand', pose: () => standing() });
            this.them = new Body(this.themDress(), { name: 'stand', pose: () => standing() });
            app.root.addChild(this.you.entity);
            app.root.addChild(this.them.entity);
        }
        const beam = (r: number, c: RGB) => { const m = new MeshBuilder(); m.addBeam([0, 0, 0], [0, -1, 0], r, c, 5); return m; };
        const sling = beam(0.01, [36, 36, 38]);
        const blanket = new pc.Entity('Rescue blanket');
        blanket.addComponent('render', { meshInstances: [new pc.MeshInstance((this.lying ? foilOver() : foilRound()).toMesh(app.graphicsDevice), this.foil)], castShadows: true, receiveShadows: true });
        this.kit = {
            hang: crewEntity('Rescuer', buildRescuer('hang'), true), kneel: crewEntity('Rescuer kneeling', buildRescuer('kneel'), true),
            bag: crewEntity('Rescue bag', buildBag(this.themDress()), true), hook: crewEntity('Hoist hook', buildHook()), cable: crewEntity('Hoist cable', beam(0.012, [40, 42, 46])),
            blanket, seat: crewEntity('Rescue triangle', buildSeat(), true), s0: crewEntity('Sling', sling), s1: crewEntity('Sling', sling), s2: crewEntity('Sling', sling), s3: crewEntity('Sling', sling)
        };
        for (const e of Object.values(this.kit)) { e.enabled = false; app.root.addChild(e); }
        if (!this.heli) {
            this.heli = createHelicopter(this.macro, RED_WHITE);
            this.heli.body.addChild(crewEntity('Hoist arm', buildArm()));
        }
        this.heli.root.enabled = false;
        skier.enabled = false;
        document.body.classList.add('scene-on');
        setIndoorView((position, target) => { position.copy(this.from); target.copy(this.look); return true; });
        snapCamera();
    }

    // (their skis and backpack are gone; their hat's on)
    private themDress(): Dress {
        return { ...this.of!.who, feet: 'boots', poles: false, carry: undefined, skis: undefined, pack: undefined, eyes: this.of!.who.eyes === 'goggles' ? 'goggles' : 'bare' };
    }

    // Too cold to sit up: they stay lying down, and fly in the bag
    private get lying(): boolean {
        return this.of!.how !== 'well';
    }

    private takeDown() {
        setIndoorView(null);
        for (const b of [this.you, this.them]) if (b) { b.free(); b.entity.destroy(); }
        this.you = this.them = null;
        if (this.kit) {
            for (const e of Object.values(this.kit)) e.destroy();
            this.kit = null;
            skier.enabled = true;
            snapCamera();
        }
        if (this.heli) this.heli.root.enabled = false;
        this.card.classList.remove('open');
        document.body.classList.remove('scene-on');
    }

    // ---------- THE PICTURES ----------

    private height(x: number, z: number): number {
        return this.ground.surfaceHeight(x, z) + this.ground.drawnLift(x, z);
    }

    // A place `along` metres from where they wait towards you, `across` to the side
    private at(along: number, across: number): { x: number; z: number } {
        return { x: this.spot.x + this.a.x * along + this.s.x * across, z: this.spot.z + this.a.z * along + this.s.z * across };
    }

    // The next picture: who's in it, and where the camera is
    private cut() {
        const kit = this.kit!, name = this.shots[this.shot];
        for (const e of Object.values(kit)) e.enabled = false;
        const heli = name !== 'out';
        this.heli!.root.enabled = heli;
        const people = this.of!.how !== 'alarm';
        if (this.you) this.you.entity.enabled = true;
        if (this.them) this.them.entity.enabled = people && (name !== 'up' && name !== 'away' || name === 'up' && !this.lying);
        const { x, z } = this.spot, h = this.height(x, z);
        const toYou = Math.atan2(this.a.x, this.a.z) * 180 / Math.PI, down = Math.atan2(this.d.x, this.d.z) * 180 / Math.PI;
        if (name === 'out') {
            const mx = this.of!.pit.x + this.a.x * 0.85, mz = this.of!.pit.z + this.a.z * 0.85;
            this.film(new pc.Vec3(mx, this.height(mx, mz) + 0.62, mz), 3.7, this.lying ? 1.7 : 1.3, toYou + 78, 0.5);
        } else if (name === 'wait') {
            // (from behind them, looking out to where it comes from)
            this.film(new pc.Vec3(x, h + 1.5, z), 5.6, 0.75, down + 162, 0.3);
        } else if (name === 'down') this.film(new pc.Vec3(x, h + 1.9, z), 6.4, 0.2, down + 118, 0.4);
        else if (name === 'up') this.film(new pc.Vec3(x, h + 3, z), 9, -0.6, down + 62, 0.5);
        else this.film(new pc.Vec3(x, h + 2.2, z), 7.5, 0.3, down + 166, 0.2);
    }

    // The camera `far` metres from `target`, `up` above it, in the direction
    // `turn` (degrees) or the nearest to it with nothing in between; it
    // moves slowly sideways (`drift` metres a second... a little)
    private film(target: pc.Vec3, far: number, up: number, turn: number, drift: number) {
        this.look.copy(target);
        const low = this.height(target.x, target.z) + 0.35;         // (you want to see them down to the snow)
        let best = -Infinity;
        for (const off of [0, 20, -20, 40, -40, 65, -65, 90, -90, 130, -130, 180]) for (const lift of [0, 0.7, 1.5]) {
            const t = rad(turn + off), px = target.x + Math.sin(t) * far, pz = target.z + Math.cos(t) * far;
            const floor = this.height(px, pz) + 0.55, py = Math.max(floor, target.y + up + lift);
            let clear = Infinity;
            for (let k = 1; k < 20; k++) {
                const u = k / 20;
                clear = Math.min(clear, (mix(py, low, u) - this.height(mix(px, target.x, u), mix(pz, target.z, u))) / (1.05 - u));
            }
            const score = Math.min(clear, 0.35) * 5 - Math.abs(off) / 90 - Math.max(0, py - target.y - up) * 0.4;
            if (score <= best) continue;
            best = score;
            this.from.set(px, py, pz);
            this.side.set(Math.cos(t) * drift, 0, -Math.sin(t) * drift);
        }
    }

    // The camera follows a moving thing, softly
    private follow(x: number, y: number, z: number, dt: number, quick = 3) {
        const k = 1 - Math.exp(-quick * dt);
        this.look.set(mix(this.look.x, x, k), mix(this.look.y, y, k), mix(this.look.z, z, k));
    }

    // Somebody there, facing `heading`, their feet on the snow as it lies
    private put(b: Body, x: number, z: number, heading: number, pose: Pose, y = this.height(x, z), plant = true) {
        b.entity.setPosition(x, y, z);
        b.entity.setEulerAngles(0, heading, 0);
        if (plant) {
            const s = Math.sin(rad(heading)), c = Math.cos(rad(heading));
            for (const f of pose.feet) f.y += Math.max(-0.3, Math.min(0.3, this.height(x + f.x * c + f.z * s, z - f.x * s + f.z * c) - y));
        }
        b.pose = pose;
        if (b.detail(cameraEntity.getPosition().distance(b.entity.getPosition()))) b.show();
    }

    // A spot in the world, seen from somebody (to put their hands there)
    private seenFrom(b: { x: number; y: number; z: number; heading: number }, p: Vec3Tuple): Vec3Tuple {
        const dx = p[0] - b.x, dz = p[2] - b.z, s = Math.sin(rad(b.heading)), c = Math.cos(rad(b.heading));
        return [dx * c - dz * s, p[1] - b.y, dx * s + dz * c];
    }

    private play(name: Shot, t: number, dt: number) {
        this.from.x += this.side.x * dt;
        this.from.z += this.side.z * dt;
        const floor = this.height(this.from.x, this.from.z) + 0.5;
        if (this.from.y < floor) this.from.y = floor;
        if (name === 'out') { if (this.lying) this.dragOut(t); else this.helpOut(t); return; }
        this.fly(name, t, dt);
        const { x, z } = this.spot, h = this.height(x, z);
        const kit = this.kit!;
        if (name === 'wait') {
            this.together(t);
            // (down on them first, then up to the helicopter)
            const p = this.heli!.root.getPosition(), up = smooth((t - 1.0) / 2.4) * 0.55;
            this.follow(mix(x, p.x, up * 0.2), mix(h + 0.95, p.y, up * 0.27), mix(z, p.z, up * 0.2), dt, t < 0.05 ? 100 : 3);
            return;
        }
        // the rescuer lands beside them (and hangs in front of them going up)
        const free = this.lying ? { x: this.d.x * 0.85, z: this.d.z * 0.85 } : { x: -this.d.z * 0.95, z: this.d.x * 0.95 };        // (the side you're not on)
        const beside = { x: x + free.x, z: z + free.z }, hoist = this.hoist();
        if (name === 'down') {
            this.together(t + 6);
            const land = smooth(t / 2.7), swing = Math.sin(t * 2.1) * 0.25 * (1 - land);
            const y = this.height(beside.x, beside.z) + (1 - land) * 6.5;
            const heading = Math.atan2(x - beside.x, z - beside.z) * 180 / Math.PI + (1 - land) * 70;
            this.onHook(kit.hang, beside.x + swing, y, beside.z + swing * 0.6, heading, hoist);
            this.follow(mix(x, beside.x, 0.4), Math.max(h + 0.9, y + 0.4), mix(z, beside.z, 0.4), dt);
            return;
        }
        if (name === 'up') {
            const rise = t < 1.1 ? 0 : 2.3 * (t - 1.1) * smooth((t - 1.1) / 1.2), swing = Math.min(1, rise) * 0.16;
            const px = x + Math.sin(t * 1.3) * swing, pz = z + Math.cos(t * 1.1) * swing, turn = Math.atan2(this.d.x, this.d.z) * 180 / Math.PI + 62 + rise * 7;
            this.onHook(kit.hang, px, h + rise, pz, turn, hoist);
            const hookAt = kit.hook.getPosition(), s = Math.sin(rad(turn)), c = Math.cos(rad(turn));
            if (this.lying) {
                kit.bag.enabled = true;
                kit.bag.setPosition(px + s * 0.55, h + rise + 0.68 * smooth(rise * 3) + 0.03, pz + c * 0.55);
                kit.bag.setEulerAngles(0, turn + 90, 0);
                const m = kit.bag.getWorldTransform(), corner = new pc.Vec3();
                BAG_CORNERS.forEach((b, k) => { const e = kit[`s${k}` as 's0']; e.enabled = true; m.transformPoint(new pc.Vec3(...b), corner); beamBetween(e, hookAt, corner); });
            } else if (this.them) {
                // (sitting in the rescue triangle, facing the rescuer)
                const tx = px + s * 0.5, tz = pz + c * 0.5, ty = h + rise + 0.12;
                this.put(this.them, tx, tz, turn + 180, triangled(), ty, false);
                kit.seat.enabled = true;
                kit.seat.setPosition(tx, ty, tz);
                kit.seat.setEulerAngles(0, turn + 180, 0);
                const m = kit.seat.getWorldTransform(), end = new pc.Vec3();
                SEAT_ENDS.forEach((b, k) => { const e = kit[`s${k}` as 's0']; e.enabled = true; m.transformPoint(new pc.Vec3(...b), end); beamBetween(e, hookAt, end); });
            }
            const o = this.at(1.5, 0.9);
            this.watch(o.x, o.z, px, h + rise + 1.2, pz, 0);
            this.follow(px, h + 1.1 + rise * 0.92, pz, dt);
            return;
        }
        // away: you wave after them
        const p = this.heli!.root.getPosition();
        this.watch(x, z, p.x, p.y, p.z, smooth((t - 0.5) / 0.8) * (1 - smooth((t - 4.4) / 0.8)), t);
        // (you a little to the right: the caption is on the left)
        const l = Math.hypot(x - this.from.x, z - this.from.z) || 1, lx = (z - this.from.z) / l * 2.4, lz = -(x - this.from.x) / l * 2.4;
        this.follow(mix(x, p.x, 0.24) + lx, Math.max(h + 1.2, mix(h + 1.4, p.y, 0.24)), mix(z, p.z, 0.24) + lz, dt, t < 0.05 ? 100 : 2.5);
    }

    // Somebody on the hook, the cable up to the helicopter
    private onHook(who: pc.Entity, x: number, y: number, z: number, heading: number, hoist: pc.Vec3) {
        const kit = this.kit!;
        who.enabled = kit.hook.enabled = kit.cable.enabled = true;
        who.setPosition(x, y, z);
        who.setEulerAngles(0, heading, 0);
        kit.hook.setPosition(x, y + HANG, z);
        beamBetween(kit.cable, hoist, kit.hook.getPosition());
    }

    // ---------- OUT OF THE PIT ----------

    // They can stand: you take their arms, they come up and climb out to you
    private helpOut(t: number) {
        const { pit } = this.of!, a = this.a, s = this.s;
        const yaw = Math.atan2(a.x, a.z) * 180 / Math.PI;
        const up = smooth((t - 1.7) / 1.4), out = smooth((t - 3.1) / 1.7);
        // them: sat in the pit, up on their feet, out over the edge
        const go = 0.05 + 1.2 * out;
        const x = pit.x + a.x * go, z = pit.z + a.z * go;
        const low = this.height(pit.x + a.x * 0.05, pit.z + a.z * 0.05);
        const y = Math.max(this.height(x, z), mix(low, this.height(x, z), out));
        const pose = walking(out * 7.5, out > 0 && out < 1 ? 0.55 : 0);
        const breath = Math.sin(t * 5) * 0.8, tired = 1 - 0.55 * smooth((t - 4.8) / 1.2);
        pose.hips[1] = mix(0.42, pose.hips[1] - 0.05 * tired, up); pose.hips[2] -= 0.16 * (1 - up);
        pose.pelvis[0] = mix(-6, 8 * tired, up);
        pose.chest[0] = mix(38, 26 * tired, up) + breath; pose.chest[2] = 5 * Math.sin(t * 1.9) * up;
        pose.head[0] = mix(34 - 26 * smooth((t - 0.5) / 1.0), 14 * tired, up);
        pose.feet.forEach((f, i) => { f.z += mix(0.26, 0, up) * (i ? 1 : 0.8); });
        // you: down on a knee at the edge, then up and back a step as they come
        const back = 1.05 + 0.95 * out;
        const yx = pit.x + a.x * back - s.x * 0.12 * out, yz = pit.z + a.z * back - s.z * 0.12 * out;
        const mine = kneeling(), stood = walking(-out * 6, out > 0 && out < 1 ? 0.45 : 0);
        stood.chest[0] = 24 - 14 * out; stood.hips[1] -= 0.07; stood.head[0] = 16;
        blendInto(mine, stood, smooth((t - 2.4) / 1.2));
        mine.chest[0] += 6 * smooth(t / 0.8) - 16 * up * (1 - out);
        const themAt = { x, y, z, heading: yaw }, youAt = { x: yx, y: this.height(yx, yz), z: yz, heading: yaw + 180 };
        // the hands: yours on their arms, theirs on yours
        const reach = smooth((t - 0.3) / 0.9), mid = 0.5;
        for (const i of [0, 1]) {
            const side = i ? -1 : 1;                 // (their left is on +s... seen from them)
            const gx = mix(x, yx, mid) + s.x * 0.15 * side, gz = mix(z, yz, mid) + s.z * 0.15 * side;
            const gy = mix(themAt.y + mix(0.62, 1.12, up), youAt.y + mix(0.42, 1.12, up), 0.4);
            const p: Vec3Tuple = [gx, gy, gz];
            const h1 = this.seenFrom(themAt, p), h2 = this.seenFrom(youAt, p);
            const mineHand = mine.hands[i ? 0 : 1], theirs = pose.hands[i];
            // (theirs start round their own knees)
            const k = smooth((t - 0.8) / 0.9);
            theirs.x = mix(side * 0.12, h1[0], k); theirs.y = mix(0.45, h1[1] - 0.03, k); theirs.z = mix(0.3, h1[2] + 0.05, k); theirs.out = 0.5;
            mineHand.x = mix(mineHand.x, h2[0], reach); mineHand.y = mix(mineHand.y, h2[1] + 0.03, reach); mineHand.z = mix(mineHand.z, h2[2] + 0.07, reach); mineHand.out = 0.55;
        }
        this.put(this.them!, x, z, yaw, pose, y, out === 0 || out === 1);
        this.put(this.you!, yx, yz, yaw + 180, mine);
        this.crumble(t, x, y, z, up > 0.02 && up < 0.95 || out > 0.05 && out < 0.9);
    }

    // They can't: you pull them out backwards by the shoulders
    private dragOut(t: number) {
        const { pit } = this.of!, a = this.a;
        const yaw = Math.atan2(-a.x, -a.z) * 180 / Math.PI;         // (their back to you: both face the pit)
        // (heave, and heave again)
        const pull = (from: number) => smooth((t - from) / 1.05) / 4;
        const k = pull(1.1) + pull(2.3) + pull(3.5) + pull(4.7);
        const go = 0.1 + 1.65 * k;
        const x = pit.x + a.x * go, z = pit.z + a.z * go, y = this.height(x, z);
        const lift = 0.5 + 0.5 * Math.sin(Math.PI * 2 * (k * 4 % 1) - Math.PI / 2);
        const pose = lyingBack(lift * 0.05, this.of!.how === 'critical');
        const bx = x + a.x * 0.66, bz = z + a.z * 0.66, by = this.height(bx, bz);
        const mine = standing();
        mine.hips = [0, 0.62 + 0.05 * lift, -0.12 - 0.05 * lift]; mine.pelvis = [22, 0, 0]; mine.chest = [50 - 10 * lift, 0, 0]; mine.head = [38, 0, 0]; mine.hem = 0.05;
        const step = Math.sin(k * 4 * Math.PI) * 0.1;
        Object.assign(mine.feet[0], { x: 0.17, z: 0.1 - step, yaw: 12 });
        Object.assign(mine.feet[1], { x: -0.17, z: -0.16 + step, yaw: -12 });
        const chest = rad(pose.chest[0]), lie = this.tilt(x, z, yaw), cl = Math.cos(rad(lie)), sl = Math.sin(rad(lie));
        for (const i of [0, 1]) {
            // (under their arms)
            const side = i ? -1 : 1, armpit: Vec3Tuple = [side * 0.17, pose.hips[1] + 0.03 + 0.36 * Math.cos(chest), pose.hips[2] + 0.36 * Math.sin(chest) + 0.02];
            const h = mine.hands[i];
            h.x = armpit[0]; h.y = armpit[1] * cl - armpit[2] * sl + y - by; h.z = armpit[1] * sl + armpit[2] * cl + 0.66; h.out = 0.7;
        }
        this.put(this.them!, x, z, yaw, pose, y, false);
        this.them!.entity.setEulerAngles(lie, yaw, 0);         // (lying as the snow slopes)
        this.put(this.you!, bx, bz, yaw, mine);
        this.crumble(t, x, y, z, k > 0.02 && k < 0.98 && lift > 0.3);
    }

    // Snow breaking off as they come out of it
    private fell = 0;
    private crumble(t: number, x: number, y: number, z: number, on: boolean) {
        if (t < this.fell) this.fell = 0;
        if (!on || t - this.fell < 0.12) return;
        this.fell = t;
        throwSnow(x + (Math.random() - 0.5) * 0.7, y + 0.25 + Math.random() * 0.4, z + (Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.8, 0.5, (Math.random() - 0.5) * 0.8, 3);
    }

    // ---------- WAITING FOR THE HELICOPTER ----------

    // The two of you in the snow, the blanket round them, you beside
    private together(t: number) {
        if (!this.you || !this.them) return;
        const { x, z } = this.spot, h = this.height(x, z);
        const blanket = this.kit!.blanket;
        blanket.enabled = true;
        const face = Math.atan2(this.d.x, this.d.z) * 180 / Math.PI;
        const shiver = Math.sin(t * 34) * 0.35 * (0.6 + 0.4 * Math.sin(t * 1.7));
        const side = { x: Math.cos(rad(face)), z: -Math.sin(rad(face)) };        // (their left)
        const p = this.heli!.root.getPosition();
        const upAt = Math.min(24, Math.atan2(p.y - h - 1, Math.hypot(p.x - x, p.z - z)) * 180 / Math.PI) * smooth((t - 1.2) / 1.2);
        if (this.lying) {
            // lying across the slope, their head up a little on your knee... you over them
            const pose = lyingBack(0, this.of!.how === 'critical');
            pose.chest[0] = -66 + shiver; pose.pelvis[0] = -80; pose.head[0] = -46;
            pose.hands.forEach((q, i) => { q.x = (i ? -1 : 1) * 0.12; q.y = 0.36; q.z = -0.12; });
            const heading = face + 90;
            const lie = this.tilt(x, z, heading);
            this.put(this.them, x, z, heading, pose, h, false);
            this.them.entity.setEulerAngles(lie, heading, 0);
            blanket.setPosition(x, h, z);
            blanket.setEulerAngles(lie, heading, 0);
            const kx = x - this.d.x * 0.62 - Math.sin(rad(heading)) * 0.3, kz = z - this.d.z * 0.62 - Math.cos(rad(heading)) * 0.3;
            const mine = kneeling();
            mine.head = [mix(34, -upAt, smooth((t - 1.4) / 0.8)), 0, 0]; mine.chest[0] = mix(36, 20, smooth((t - 1.4) / 0.8));
            mine.hands.forEach((q, i) => { q.x = i ? -0.12 : 0.2; q.y = 0.36; q.z = 0.56; });
            this.put(this.you, kx, kz, face, mine);
            return;
        }
        const pose = sittingInSnow();
        pose.chest[0] += Math.sin(t * 2.2) * 1.2; pose.chest[2] = shiver; pose.head[0] = mix(16, -upAt, smooth((t - 1.6) / 1)); pose.head[2] = shiver;
        this.put(this.them, x, z, face, pose);
        blanket.setPosition(x, h, z);
        blanket.setEulerAngles(this.tilt(x, z, face) * 0.4, face + shiver * 0.5, 0);
        const kx = x + side.x * 0.6, kz = z + side.z * 0.6;
        const mine = kneeling();
        mine.pelvis = [4, 0, 0]; mine.chest = [14, -14, -4]; mine.head = [mix(12, -upAt, smooth((t - 1.2) / 0.8)), mix(-55, -4, smooth((t - 1.2) / 0.8)), 0];
        // (an arm round their shoulders, the other on their arm)
        Object.assign(mine.hands[1], { x: -0.5, y: 0.76, z: -0.16, out: 0.6 });
        Object.assign(mine.hands[0], { x: -0.16, y: 0.55, z: 0.36, out: 0.7 });
        this.put(this.you, kx, kz, face, mine);
    }

    // How the snow slopes under somebody facing that way (degrees, nose down +)
    private tilt(x: number, z: number, heading: number): number {
        const s = Math.sin(rad(heading)), c = Math.cos(rad(heading));
        return Math.max(-25, Math.min(25, Math.atan2(this.height(x - s * 0.5, z - c * 0.5) - this.height(x + s * 0.5, z + c * 0.5), 1) * 180 / Math.PI)) * 0.8;
    }

    // You, standing, looking up at it (`wave` 0..1: an arm up, waving)
    private watch(x: number, z: number, tx: number, ty: number, tz: number, wave: number, t = 0) {
        if (!this.you) return;
        const heading = Math.atan2(tx - x, tz - z) * 180 / Math.PI, pose = standing();
        pose.chest[0] = -3; pose.head[0] = -Math.max(0, Math.min(40, Math.atan2(ty - this.height(x, z) - 1.6, Math.hypot(tx - x, tz - z)) * 180 / Math.PI));
        const h = pose.hands[1], w = Math.sin(t * 6.5);
        h.x = mix(h.x, -0.36 + 0.13 * w, wave); h.y = mix(h.y, 1.9 - 0.03 * w * w, wave); h.z = mix(h.z, 0.1, wave); h.out = mix(h.out, 0.95, wave);
        pose.chest[2] = 4 * wave;
        this.put(this.you, x, z, heading, pose);
    }

    // ---------- THE HELICOPTER ----------

    private hoist(): pc.Vec3 {
        return this.heli!.body.getWorldTransform().transformPoint(new pc.Vec3(...HOIST_LOCAL));
    }

    private fly(name: Shot, t: number, dt: number) {
        const heli = this.heli!, { x, z } = this.spot, g = this.ground;
        // it holds still across the slope, its hoist right over them
        const across = Math.atan2(this.d.x, this.d.z) * 180 / Math.PI + 90, s = Math.sin(rad(across)), c = Math.cos(rad(across));
        let top = -Infinity;
        for (let k = 0; k < 8; k++) { const q = k / 8 * Math.PI * 2; top = Math.max(top, g.surfaceHeight(x + Math.cos(q) * (ROTOR_RADIUS + 3), z + Math.sin(q) * (ROTOR_RADIUS + 3))); }
        const [lx, , lz] = HOIST_LOCAL;
        let px = x - (lx * c + lz * s), pz = z - (-lx * s + lz * c), py = Math.max(this.height(x, z) + HOVER - HOIST_LOCAL[1], top + 5.5);
        let heading = across, pitch = 0, roll = 0;
        const drift = performance.now() / 1000;
        if (name === 'wait') {
            // in from the valley, slowing down, its nose up
            const k = Math.max(0, 1 - t / 7.6), far = k * k * 150;
            px += this.d.x * far; pz += this.d.z * far; py += k * k * 14;
            const turn = smooth((t - 4.2) / 2.4);
            const inward = Math.atan2(-this.d.x, -this.d.z) * 180 / Math.PI;
            heading = inward + (((across - inward) % 360 + 540) % 360 - 180) * turn;
            pitch = -9 * smooth(k * 2.2) * (1 - turn);
        } else if (name === 'away') {
            // off down the valley: nose down, turning as it goes
            const go = Math.max(0, t - 0.3), far = 2.6 * go * go;
            const turn = smooth(go / 2.6);
            px += this.d.x * far; pz += this.d.z * far; py += 0.5 * go;
            heading = across - 90 * turn;
            pitch = 13 * smooth(go / 1.4); roll = -10 * Math.sin(Math.PI * Math.min(1, go / 2.6));
        }
        // (never quite still)
        px += Math.sin(drift * 0.9) * 0.12; py += Math.sin(drift * 1.3) * 0.1;
        heli.root.setPosition(px, py, pz);
        heli.root.setEulerAngles(0, heading, 0);
        heli.body.setLocalEulerAngles(pitch + Math.sin(drift * 1.1) * 0.7, 0, roll + Math.sin(drift * 0.8) * 0.8);
        if (dt > 0) spinRotors(heli, 1, dt, this.rotors, Math.max(21, py - this.height(px, pz)));      // (a little blown snow: you want to see them)
        const cam = cameraEntity.getPosition(), r = cameraEntity.right, d = Math.hypot(px - cam.x, py - cam.y, pz - cam.z) || 1;
        setHeliSound(1, d, false, ((px - cam.x) * r.x + (pz - cam.z) * r.z) / d, name === 'away' ? 0.8 : 0.4);
    }
}

// ---------- POSES ----------

function blendInto(p: Pose, to: Pose, k: number) {
    for (let n = 0; n < 3; n++) { p.hips[n] = mix(p.hips[n], to.hips[n], k); p.pelvis[n] = mix(p.pelvis[n], to.pelvis[n], k); p.chest[n] = mix(p.chest[n], to.chest[n], k); p.head[n] = mix(p.head[n], to.head[n], k); }
    p.feet.forEach((f, i) => { const g = to.feet[i]; f.x = mix(f.x, g.x, k); f.y = mix(f.y, g.y, k); f.z = mix(f.z, g.z, k); f.pitch = mix(f.pitch, g.pitch, k); f.yaw = mix(f.yaw, g.yaw, k); });
    p.hands.forEach((h, i) => { const j = to.hands[i]; h.x = mix(h.x, j.x, k); h.y = mix(h.y, j.y, k); h.z = mix(h.z, j.z, k); h.out = mix(h.out, j.out, k); });
    p.hem = mix(p.hem, to.hem, k);
}

// On their back, the shoulders a bit up, the arms loose (`limp`: the head
// hanging to the side)
function lyingBack(lift: number, limp: boolean): Pose {
    const p = standing();
    p.hips = [0, 0.15 + lift, 0]; p.pelvis = [-66, 0, 0]; p.chest = [-52, 0, 0]; p.head = limp ? [-34, 16, 14] : [-14, 0, 0];
    p.feet.forEach((f, i) => { const s = i ? -1 : 1; f.x = s * 0.15; f.y = 0.1; f.z = 0.94 - 0.05 * i; f.pitch = -72; f.yaw = s * 16; });
    p.hands.forEach((h, i) => { const s = i ? -1 : 1; h.x = s * 0.4; h.y = 0.1; h.z = 0.1 - 0.06 * i; h.out = 0.6; });
    p.hem = 0.08;
    return p;
}

// Sitting in the snow, the knees up, the hands together in front of them
function sittingInSnow(): Pose {
    const p = standing();
    p.hips = [0, 0.14, -0.1]; p.pelvis = [-14, 0, 0]; p.chest = [20, 0, 0]; p.head = [16, 0, 0]; p.hem = 0.2;
    p.feet.forEach((f, i) => { const s = i ? -1 : 1; f.x = s * 0.12; f.z = 0.42; f.yaw = s * 6; });
    p.hands.forEach((h, i) => { h.x = i ? -0.07 : 0.07; h.y = 0.42; h.z = 0.3; h.out = 0.5; });
    return p;
}

// In the rescue triangle: sat in it as in a swing, holding on to its straps
function triangled(): Pose {
    const p = standing();
    p.hips = [0, 0.86, 0]; p.pelvis = [-12, 0, 0]; p.chest = [-2, 0, 0]; p.head = [6, 0, 0]; p.hem = 0.08;
    p.feet.forEach((f, i) => { const s = i ? -1 : 1; f.x = s * 0.14; f.y = 0.1 + 0.04 * i; f.z = 0.2 + 0.05 * i; f.pitch = 22; f.yaw = s * 8; });
    p.hands.forEach((h, i) => { h.x = i ? -0.13 : 0.13; h.y = 1.42; h.z = 0.3; h.out = 0.75; });
    return p;
}

// ---------- THEIR THINGS ----------

// (where the triangle's straps go up from: the hips either side, the front, the back)
const SEAT_ENDS: Vec3Tuple[] = [[0.24, 1.0, 0.06], [-0.24, 1.0, 0.06], [0.16, 1.32, -0.17], [-0.16, 1.32, -0.17]];

// The rescue triangle: a cloth nappy round the seat and up the back
function buildSeat(): MeshBuilder {
    const m = new MeshBuilder(), orange = light([232, 84, 20]);
    m.plain = true;
    m.shine = 70;
    m.addSurface(10, 10, (r, c) => {
        // (from between the thighs, under the seat, up the back to the shoulders)
        const u = r / 10, v = c / 5 - 1, a = -0.5 + u * 2.6;
        const wide = 0.09 + 0.14 * Math.min(1, u * 2), back = Math.max(0, u - 0.55) / 0.45;
        const y = 0.86 - 0.21 * Math.cos(Math.min(a, 1.5)) + back * 0.44, z = -0.02 - 0.23 * Math.sin(Math.min(a, 1.5)) + 0.07 * v * v * (0.4 + u);
        return [v * wide, y + 0.05 * v * v, z];
    }, { facing: [0, -0.5, -1], color: () => orange });
    return m;
}

// (creased into flat facets, every way)
const crinkle = (m: MeshBuilder, size: number) => m.warp((x, y, z) => {
    const fold = (dx: number, dy: number, dz: number, k: number, at: number) => Math.abs((((x * dx + y * dy + z * dz) * k + at) % 1 + 1) % 1 - 0.5) * 2 - 0.5;
    const e = (fold(0.9, 0.35, 0.3, 4.9, 0.1) + 0.8 * fold(-0.5, 0.6, 0.65, 7.3, 0.4) + 0.6 * fold(0.3, -0.75, 0.6, 9.7, 0.8) + 0.4 * fold(0.7, 0.7, -0.4, 13.3, 0.3)) * size;
    const l = Math.hypot(x, z) || 1;
    return [x + x / l * e, y + e * 0.5, z + z / l * e];
});

// The foil round somebody sitting: from the neck down to the snow
function foilRound(): MeshBuilder {
    const m = new MeshBuilder();
    m.addLoft([
        { y: -0.12, z: 0.1, w: 0.47, d: 0.63 }, { y: 0.1, z: 0.09, w: 0.43, d: 0.56 }, { y: 0.34, z: 0.06, w: 0.405, d: 0.49 },
        { y: 0.52, z: 0.02, w: 0.385, d: 0.4 }, { y: 0.64, z: -0.01, w: 0.35, d: 0.315 }, { y: 0.72, z: 0.01, w: 0.26, d: 0.245 }, { y: 0.785, z: 0.05, w: 0.16, d: 0.175 }
    ], { sides: 72, steps: 10, color: () => light(GOLD), open: 'both' });
    crinkle(m, 0.03);
    return m;
}

// ...over somebody lying on their back, up to the chin
function foilOver(): MeshBuilder {
    const m = new MeshBuilder();
    m.addSurface(60, 44, (r, c) => {
        const u = r / 60, v = c / 22 - 1, z = -0.4 + 1.66 * u;
        const h = 0.52 - 0.03 * smooth((u - 0.2) / 0.3) - 0.4 * smooth((u - 0.92) / 0.08);
        const w = 0.5 - 0.08 * u;
        return [v * w, Math.max(-0.05, (h + 0.05) * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v), 2.6)), 0.55) - 0.05), z];
    }, { facing: [0, 1, 0], color: () => light(GOLD) });
    crinkle(m, 0.024);
    return m;
}

