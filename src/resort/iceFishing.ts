import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { showHint, showTrick } from '../hud';
import { earn } from '../career';
import { clockMinutes } from '../dayClock';
import type { PlayerInput } from '../input';
import { toLocal } from './geo.ts';
import { LAKES } from './photoSpots.ts';
import type { ResortGround } from './resortGround.ts';
import { makeFish, type FishKind } from './fishModels.ts';

// --------------------------------------------------
// ICE FISHING
// The lakes up here are frozen all winter, under half a metre of ice.
// Stop out on one (on your skis or on foot, a few metres in from the
// shore) and press E: you drill a hole with a hand auger, set a short
// ice rod on its little stand over it and let the line down to the
// bottom. Then you wait. The rod tip twitches when a fish noses the
// bait; when it dips hard, that's the bite: E to strike, then W to reel
// it up. When the fish runs, the line goes tight: ease off W and let it
// take line, or the line snaps. E again packs up.
//
// The fish are the ones the Swiss fauna records (info fauna) have in
// and around Zermatt's lakes: rainbow trout (stocked), brook trout,
// brown trout and the little common minnow; each lake has its own mix
// (no arctic char: none are recorded here). High-lake fish grow slowly
// in the short summers, so they're small. As the Valais rules have it,
// a trout under 24 cm goes back in the hole. Fish bite best in the low
// light of morning and evening. Lakes above 2,800 m have no fish at
// all. Your biggest of each kind is kept (and the first of each kind
// is worth some reputation). The catch lies on the ice beside the hole
// for a moment (resort/fishModels.ts).
// --------------------------------------------------

interface Fish {
    kind: FishKind;
    name: string;
    min: number;                 // length (cm)
    max: number;
    k: number;                   // how plump (weight in g = k * length³ / 100)
    legal: number;               // the smallest you may keep (cm; Valais)
}

const FISH: Record<FishKind, Fish> = {
    rainbow: { kind: 'rainbow', name: 'Rainbow trout', min: 20, max: 42, k: 1.1, legal: 24 },
    brook: { kind: 'brook', name: 'Brook trout', min: 15, max: 32, k: 1.0, legal: 24 },
    brown: { kind: 'brown', name: 'Brown trout', min: 18, max: 40, k: 1.05, legal: 24 },
    minnow: { kind: 'minnow', name: 'Minnow', min: 5, max: 10, k: 0.85, legal: 0 }
};

// What lives in which lake (info fauna's records in and around each);
// the other lakes: a bit of everything
const IN_LAKE: Record<string, Partial<Record<FishKind, number>>> = {
    riffelsee: { brook: 3, rainbow: 3, brown: 1, minnow: 2 },
    stellisee: { rainbow: 3, minnow: 3 },
    leisee: { rainbow: 3, minnow: 3 },
    other: { minnow: 3, rainbow: 2, brook: 2, brown: 1 }
};
const NO_FISH_ABOVE = 2800;      // metres: lakes higher than this have none

const SAVE_KEY = 'alpine-fishing';
const IN_FROM_SHORE = 3;         // metres in from the shore, at least (the ice is thin at the edge)
const DRILL_TIME = 4;            // seconds to drill through
const BITE_WINDOW = 1.6;         // seconds to strike when it bites
const REEL_SPEED = 1.3;          // metres of line a second, reeling in
const HOLE_AHEAD = 1.0;          // the hole, this far in front of you
const ROD_LENGTH = 0.7;

type Stage = 'off' | 'drill' | 'wait' | 'bite' | 'fight';

interface Log { caught: number; best: Record<string, number> }

function loadLog(): Log {
    try {
        const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as Log | null;
        if (saved && typeof saved.caught === 'number' && saved.best) return saved;
    } catch { /* (a broken save: start a new log) */ }
    return { caught: 0, best: {} };
}

function material(r: number, g: number, b: number, gloss = 0.3): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuse.set(r, g, b);
    m.gloss = gloss;
    m.update();
    return m;
}

function piece(parent: pc.Entity, type: 'cylinder' | 'box' | 'sphere', mat: pc.StandardMaterial,
    position: [number, number, number], scale: [number, number, number], shadows = false): pc.Entity {
    const e = new pc.Entity();
    e.addComponent('render', { type, castShadows: shadows, receiveShadows: true });
    e.render!.meshInstances[0].material = mat;
    e.setLocalPosition(...position);
    e.setLocalScale(...scale);
    parent.addChild(e);
    return e;
}

export class IceFishing {
    private readonly ground: ResortGround;
    private readonly named: { id: string; name: string; x: number; z: number }[];
    private stage: Stage = 'off';
    private hint = '';
    private wasPressed = false;
    private log = loadLog();

    // where you're fishing
    private spotX = 0;
    private spotZ = 0;
    private lakeName = '';
    private lakeId = 'other';
    private ice = 0.5;           // the ice's thickness (m)
    private depth = 8;           // the lake's depth here (m)

    private time = 0;            // seconds in this stage
    private biteAt = 0;
    private twitch = 0;          // the rod tip's nod (decays)
    private nextTwitch = 0;
    private fish: { kind: Fish; length: number; grams: number } | null = null;
    private line = 0;            // metres of line still out
    private tension = 0;         // 0..1 (over 1: the line snaps)
    private running = false;     // the fish is pulling away
    private runTimer = 0;
    private runLength = 0;
    private caught: pc.Entity | null = null;
    private caughtTime = 0;
    private caughtFor = 0;

    // what you see
    private readonly root = new pc.Entity('Ice fishing');
    private readonly auger = new pc.Entity('Ice auger');
    private readonly rod = new pc.Entity('Ice rod');
    private readonly lineEntity: pc.Entity;
    private readonly hole: pc.Entity;
    private readonly holeY = { value: 0 };
    private readonly tip = new pc.Vec3();
    private readonly rodBase = new pc.Vec3();

    constructor(ground: ResortGround) {
        this.ground = ground;
        this.named = LAKES.map(lake => {
            const [x, z] = toLocal(ground.resort.origin, lake.lon, lake.lat);
            return { id: lake.id, name: lake.id[0].toUpperCase() + lake.id.slice(1), x, z };
        });

        const water = material(0.015, 0.04, 0.055, 0.95);
        const slush = material(0.58, 0.63, 0.7, 0.45);
        const chips = material(0.6, 0.66, 0.74, 0.2);
        const steel = material(0.55, 0.57, 0.6, 0.8);
        const black = material(0.05, 0.05, 0.06, 0.4);
        const red = material(0.7, 0.08, 0.06, 0.5);
        const lineMat = material(0.9, 0.9, 0.85, 0.2);

        // the hole: dark water in a ring of slush, the drilled ice heaped round it
        this.hole = piece(this.root, 'cylinder', water, [0, 0.012, 0], [0.18, 0.01, 0.18]);
        piece(this.root, 'cylinder', slush, [0, 0.003, 0], [0.3, 0.005, 0.3]);
        // (the auger throws up a ring of shavings: low, flattened lumps and slivers)
        for (let i = 0; i < 30; i++) {
            const a = i * 2.4 + 0.3, r = 0.16 + (i % 5) * 0.035 + (i % 3) * 0.01;
            const s = 0.012 + (i % 5) * 0.006;
            const chip = piece(this.root, 'sphere', chips, [Math.sin(a) * r, s * 0.15, Math.cos(a) * r], [s * 1.6, s * 0.45, s]);
            chip.setLocalEulerAngles(i * 7 % 20, i * 41, i * 11 % 15);
        }

        // the hand auger (only while drilling): a steel shaft, a T handle
        piece(this.auger, 'cylinder', steel, [0, 0.55, 0], [0.035, 1.1, 0.035], true);
        piece(this.auger, 'cylinder', steel, [0, 1.1, 0], [0.025, 0.5, 0.025], true).setLocalEulerAngles(0, 0, 90);
        piece(this.auger, 'cylinder', red, [0, 0.1, 0], [0.13, 0.2, 0.13]);
        this.root.addChild(this.auger);

        // the rod on its stand (pointing out over the hole) and its line
        const grip = new pc.Entity();
        this.rod.addChild(grip);
        grip.setLocalEulerAngles(-90, 0, 0);       // (a cylinder stands up along y: laid along the rod's -z)
        piece(grip, 'cylinder', black, [0, 0.08, 0], [0.028, 0.16, 0.028], true);
        piece(grip, 'cylinder', black, [0, ROD_LENGTH / 2, 0], [0.01, ROD_LENGTH, 0.01], true);
        piece(grip, 'cylinder', red, [0, ROD_LENGTH - 0.01, 0], [0.012, 0.02, 0.012]);
        piece(grip, 'cylinder', steel, [0, 0.2, -0.03], [0.04, 0.03, 0.04]).setLocalEulerAngles(90, 0, 0);   // the reel
        this.root.addChild(this.rod);
        this.lineEntity = piece(this.root, 'cylinder', lineMat, [0, 0, 0], [0.003, 1, 0.003]);
        const stand = piece(this.root, 'cylinder', black, [0, 0, 0], [0.012, 0.16, 0.012]);
        stand.name = 'Rod stand';

        this.root.enabled = false;
        app.root.addChild(this.root);
    }

    private setHint(text: string) {
        if (text !== this.hint) { this.hint = text; showHint(text); }
    }

    // Can you fish where you are now? (a lake's name, or null)
    private lakeHere(): { id: string; name: string; level: number } | null {
        if (player.riding || player.onCarpet || player.queued || player.towed >= 0 || player.airborne || player.gliding
            || player.wingsuit || player.climbing || player.indoors || player.crashTimer > 0 || player.akja || player.skiJumper
            || player.sledding || player.inHeli || player.inTaxi || player.rocketFlight) return null;
        const spot = this.ground.lakeSpot(player.x, player.z);
        if (!spot || spot.inside < IN_FROM_SHORE) return null;
        let name = 'Frozen lake', id = 'other';
        for (const lake of this.named) if (Math.hypot(player.x - lake.x, player.z - lake.z) < 350) { name = lake.name; id = lake.id; }
        return { id, name, level: spot.level };
    }

    // (before the lifts: out on the ice, E is the fishing's)
    update(dt: number, input: PlayerInput) {
        const pressed = input.board && !this.wasPressed;
        this.wasPressed = input.board;

        if (this.stage === 'off') {
            const lake = player.speed < 0.8 ? this.lakeHere() : null;
            if (!lake) { if (this.hint) this.setHint(''); return; }
            if (lake.level > NO_FISH_ABOVE) {
                this.setHint(`${lake.name.toUpperCase()} · ${Math.round(lake.level).toLocaleString('en')} M · TOO HIGH: NO FISH LIVE UP HERE`);
                return;
            }
            this.setHint(`${lake.name.toUpperCase()} · FROZEN · PRESS E TO ICE FISH`);
            if (pressed) {
                input.board = false;
                this.start(lake.id, lake.name);
            }
            return;
        }

        // Moved off (restarted, crashed, taken away): pack up
        if (Math.hypot(player.x - this.spotX, player.z - this.spotZ) > 1.5 || !this.lakeHere()) {
            this.stop();
            return;
        }

        // While you fish you stand still: the keys are the fishing's
        const reeling = input.accelerate;
        input.board = input.accelerate = input.brake = input.left = input.right = input.jump = false;
        input.feet = input.grab = input.glide = input.wingsuit = input.skins = input.rocket = false;
        input.steer = null;
        player.speed = 0;

        this.time += dt;
        if (pressed && this.stage !== 'bite') {
            this.stop();
            showTrick(this.log.caught ? `PACKED UP · ${this.log.caught} FISH CAUGHT SO FAR` : 'PACKED UP', 2);
            return;
        }

        switch (this.stage) {
            case 'drill': {
                const done = Math.min(1, this.time / DRILL_TIME);
                this.auger.enabled = true;
                this.auger.setLocalPosition(0, 0.15 - done * 0.15, 0);
                this.auger.setLocalEulerAngles(0, this.time * 400, 0);
                this.hole.setLocalScale(0.18 * done, 0.01, 0.18 * done);
                this.setHint(`DRILLING THROUGH THE ICE · ${Math.round(this.ice * 100 * done)} CM`);
                if (done >= 1) {
                    this.auger.enabled = false;
                    this.showRod(true);
                    showTrick(`THROUGH! ICE ${Math.round(this.ice * 100)} CM · LINE DOWN ${Math.round(this.depth)} M`, 2.5);
                    this.bait();
                }
                break;
            }
            case 'wait': {
                this.setHint(`${this.lakeName.toUpperCase()} · LINE DOWN ${Math.round(this.depth)} M · WAITING FOR A BITE · E TO PACK UP`);
                if (this.time > this.nextTwitch) {
                    this.twitch = 0.25 + Math.random() * 0.35;
                    this.nextTwitch = this.time + 2 + Math.random() * 6;
                }
                if (this.time > this.biteAt) {
                    this.stage = 'bite';
                    this.time = 0;
                    showTrick('BITE!', 1.2);
                }
                break;
            }
            case 'bite': {
                this.twitch = 1;
                this.setHint('BITE! PRESS E TO STRIKE');
                if (pressed) this.hook();
                else if (this.time > BITE_WINDOW) {
                    showTrick('TOO LATE · IT TOOK THE BAIT', 1.8);
                    this.bait();
                }
                break;
            }
            case 'fight':
                this.fight(dt, reeling);
                break;
        }
        this.placeRod(dt);
        this.updateCatch(dt);
    }

    private start(id: string, name: string) {
        this.lakeId = id;
        this.lakeName = name;
        this.spotX = player.x;
        this.spotZ = player.z;
        this.ice = 0.4 + Math.random() * 0.25;
        this.depth = 4 + Math.random() * 12;
        const h = player.heading * Math.PI / 180;
        const hx = player.x + Math.sin(h) * HOLE_AHEAD, hz = player.z + Math.cos(h) * HOLE_AHEAD;
        this.holeY.value = this.ground.surfaceHeight(hx, hz);
        this.root.setPosition(hx, this.holeY.value, hz);
        this.root.setEulerAngles(0, player.heading, 0);
        this.root.enabled = true;
        this.showRod(false);
        this.auger.enabled = true;
        this.hole.setLocalScale(0.001, 0.01, 0.001);
        this.stage = 'drill';
        this.time = 0;
        player.speed = 0;
    }

    private stop() {
        this.caught?.destroy();
        this.caught = null;
        this.stage = 'off';
        this.root.enabled = false;
        this.setHint('');
    }

    private showRod(on: boolean) {
        this.rod.enabled = on;
        this.lineEntity.enabled = on;
        this.root.findByName('Rod stand')!.enabled = on;
    }

    // A fresh bait down: how long till a bite (fish bite best at dawn and dusk)
    private bait() {
        this.stage = 'wait';
        this.time = 0;
        const hour = clockMinutes() / 60;
        const light = (hour > 6 && hour < 9.5) || (hour > 15.5 && hour < 19) ? 0.65 : hour < 6 || hour > 21 ? 1.4 : 1;
        this.biteAt = (8 + Math.random() * 22) * light;
        this.nextTwitch = 1.5 + Math.random() * 3;
    }

    private hook() {
        // which fish (by what lives in this lake), and how big (most are small)
        const mix = IN_LAKE[this.lakeId] ?? IN_LAKE.other;
        const kinds = Object.keys(mix) as FishKind[];
        let roll = Math.random() * kinds.reduce((sum, k) => sum + mix[k]!, 0);
        let kind = FISH[kinds[0]];
        for (const k of kinds) { roll -= mix[k]!; if (roll <= 0) { kind = FISH[k]; break; } }
        const length = kind.min + (kind.max - kind.min) * Math.pow(Math.random(), 1.8);
        this.fish = { kind, length, grams: kind.k * length ** 3 / 100 };
        this.line = this.depth;
        this.tension = 0.2;
        this.running = false;
        this.runTimer = 1 + Math.random() * 2;
        this.stage = 'fight';
        this.time = 0;
        showTrick('FISH ON!', 1.2);
    }

    // Reel it up: W reels in; when it runs, ease off (it takes line) or the line snaps
    private fight(dt: number, reeling: boolean) {
        const fish = this.fish!;
        const strength = Math.min(1.2, Math.max(0.1, fish.grams / 500));
        this.runTimer -= dt;
        if (this.runTimer <= 0) {
            this.running = !this.running && strength > 0.15;
            this.runTimer = this.runLength = this.running ? 0.8 + Math.random() * 1.4 * strength : 1.5 + Math.random() * 2.5;
            if (this.running) showTrick('IT\'S RUNNING!', 0.9);
        }
        if (this.running) {
            // (a moment to react before it bites: the first half second of a run pulls gently)
            if (reeling) this.tension += (this.runTimer > this.runLength - 0.5 ? 0.15 : 0.3 + 0.35 * strength) * dt;
            else {
                this.line = Math.min(this.depth + 8, this.line + (0.4 + 0.8 * strength) * dt);
                this.tension = Math.max(0.15, this.tension - 0.7 * dt);
            }
        } else if (reeling) {
            this.line -= REEL_SPEED * dt;
            const steady = 0.2 + 0.35 * strength;
            this.tension += (steady - this.tension) * Math.min(1, 1.5 * dt);
        } else this.tension = Math.max(0.05, this.tension - 0.5 * dt);
        this.twitch = 0.4 + this.tension * 0.6;

        if (this.tension >= 1) {
            showTrick('SNAP! THE LINE BROKE · IT GOT AWAY', 2.2);
            this.bait();
            return;
        }
        if (this.line <= 0) { this.landed(fish); return; }
        const pull = this.running ? (reeling ? ' · IT\'S RUNNING! DON\'T HOLD W' : ' · IT\'S RUNNING') : '';
        this.setHint(`FISH ON · HOLD W TO REEL · ${this.line.toFixed(1)} M TO GO · LINE TENSION ${Math.round(this.tension * 100)}%${pull}`);
    }

    private landed(fish: { kind: Fish; length: number; grams: number }) {
        const name = fish.kind.name;
        const cm = Math.round(fish.length);
        const weight = fish.grams < 1000 ? `${Math.round(fish.grams)} G` : `${(fish.grams / 1000).toFixed(2)} KG`;
        const best = this.log.best[name];
        this.log.caught++;
        let note = '';
        if (best === undefined) note = ' · YOUR FIRST';
        else if (cm > best) note = ` · NEW BEST (WAS ${best} CM)`;
        if (best === undefined || cm > best) this.log.best[name] = cm;
        try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.log)); } catch { /* (full: just not kept) */ }
        const undersize = fish.length < fish.kind.legal;
        const keep = undersize ? ` · UNDER ${fish.kind.legal} CM: BACK IN THE HOLE` : fish.kind.kind === 'minnow' ? ' · BACK IT GOES' : '';
        showTrick(`${name.toUpperCase()} · ${cm} CM · ${weight}${note}${keep}`, 4.5);
        if (best === undefined) earn(0, 25, `FIRST ${name.toUpperCase()}`);
        this.showCatch(fish.kind.kind, fish.length / 100, undersize || fish.kind.kind === 'minnow' ? 3 : 7);
        this.fish = null;
        this.bait();
    }

    // The catch on the ice beside the hole, flapping at first
    private showCatch(kind: FishKind, length: number, seconds: number) {
        this.caught?.destroy();
        // (laid on its side on the ice, to the left of the hole; the holder
        // turns it, the fish itself rolls a little as it flaps)
        const holder = new pc.Entity('Caught fish');
        const fish = makeFish(kind, length);
        holder.addChild(fish);
        this.root.addChild(holder);
        holder.setLocalPosition(-0.42, 0.045 * length + 0.008, -0.1);
        this.caught = holder;
        this.caughtTime = 0;
        this.caughtFor = seconds;
    }

    private updateCatch(dt: number) {
        const holder = this.caught;
        if (!holder) return;
        this.caughtTime += dt;
        if (this.caughtTime > this.caughtFor) { holder.destroy(); this.caught = null; return; }
        const flap = Math.max(0, 1 - this.caughtTime / 2.5);
        const bend = Math.sin(this.caughtTime * 14) * 25 * flap;
        holder.setLocalEulerAngles(0, 70 + bend, 0);
        holder.children[0].setLocalEulerAngles(0, 0, 90 - Math.abs(bend) * 0.4);
    }

    // The rod over the hole: its tip nods when a fish noses the bait,
    // dips on a bite and bends with the line's pull
    private placeRod(dt: number) {
        if (!this.rod.enabled) return;
        this.twitch = Math.max(0, this.twitch - dt * (this.stage === 'wait' ? 2.5 : 0.5));
        const nod = this.stage === 'wait' ? Math.sin(this.time * 18) * this.twitch * 0.04
            : -this.twitch * (0.08 + 0.03 * Math.sin(this.time * 25));
        // (in the hole's own frame: you're behind it, at -z; the rod reaches out from beside you)
        const root = this.root;
        root.getWorldTransform().transformPoint(new pc.Vec3(0.25, 0.14, -0.55), this.rodBase);
        root.getWorldTransform().transformPoint(new pc.Vec3(0, 0.42 + nod, 0), this.tip);
        this.rod.setPosition(this.rodBase);
        this.rod.lookAt(this.tip);
        // (the rod's length, not to the tip point: stretched along it)
        const stand = root.findByName('Rod stand')!;
        stand.setLocalPosition(0.25, 0.07, -0.55);
        const top = this.tip.y, bottom = this.holeY.value + 0.01;
        this.lineEntity.setPosition(this.tip.x, (top + bottom) / 2, this.tip.z);
        this.lineEntity.setLocalScale(0.003, Math.max(0.01, top - bottom), 0.003);
    }
}
