import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { rodJoint, plantGear, BUCKET_TOP } from '../skier';
import { looseGear } from '../yardSale';
import { skiMaterial, poleMaterial } from '../materials';
import { MeshBuilder } from '../meshBuilder';
import { showHint, showTrick } from '../hud';
import { earn } from '../career';
import { clockMinutes } from '../dayClock';
import type { PlayerInput } from '../input';
import { toLocal } from './geo.ts';
import { LAKES } from './photoSpots.ts';
import type { ResortGround } from './resortGround.ts';
import { makeFish, type FishKind } from './fishModels.ts';
import { loadFishLog, saveFishLog } from '../fishingLog';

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
// is worth some reputation; the career page's FISHING tab shows the log:
// fishingLog.ts). The catch lies on the ice beside the hole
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

const IN_FROM_SHORE = 3;         // metres in from the shore, at least (the ice is thin at the edge)
const DRILL_TIME = 4;            // seconds to drill through
const BITE_WINDOW = 1.6;         // seconds to strike when it bites
const REEL_SPEED = 1.3;          // metres of line a second, reeling in
const HOLE_AHEAD = 0.95;         // the hole, this far in front of you (the rod's tip over it, sat on the bucket)
const ROD_BELOW = 0.6;           // the rod: from the hand to the tip
const ROD_ABOVE = 0.1;           // ...and the butt of the handle behind the hand
const BUCKET_Z = -HOLE_AHEAD - 0.06;     // the bucket under you (skier.ts: FISH_HIP_Z)

type Stage = 'off' | 'drill' | 'wait' | 'bite' | 'fight';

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
    private log = loadFishLog();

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
    private readonly rod = new pc.Entity('Ice rod');          // (held in the right hand: skier.ts rodJoint)
    private readonly lineHolder = new pc.Entity('Fishing line');
    private readonly lineEntity: pc.Entity;
    private readonly hole: pc.Entity;
    private readonly shavings: pc.Entity;
    private readonly seated: pc.Entity[] = [];                 // the bucket, the skis and poles stuck in the snow
    private readonly tip = new pc.Vec3();
    private readonly holePoint = new pc.Vec3();
    private reel = 0;
    private reeling = false;

    constructor(ground: ResortGround) {
        this.ground = ground;
        this.named = LAKES.map(lake => {
            const [x, z] = toLocal(ground.resort.origin, lake.lon, lake.lat);
            return { id: lake.id, name: lake.id[0].toUpperCase() + lake.id.slice(1), x, z };
        });

        const water = material(0.015, 0.04, 0.055, 0.95);
        const steel = material(0.55, 0.57, 0.6, 0.8);
        const black = material(0.05, 0.05, 0.06, 0.4);
        const red = material(0.7, 0.08, 0.06, 0.5);
        const cork = material(0.55, 0.42, 0.28, 0.2);
        const lineMat = material(0.9, 0.9, 0.85, 0.2);
        const bucketMat = material(0.86, 0.42, 0.1, 0.55);

        // the hole: dark water, the drilled ice heaped round it
        this.hole = piece(this.root, 'cylinder', water, [0, 0.012, 0], [0.18, 0.01, 0.18]);
        const shavingsMat = new pc.StandardMaterial();
        shavingsMat.diffuseVertexColor = true;
        shavingsMat.gloss = 0.35;
        shavingsMat.update();
        this.shavings = new pc.Entity('Ice shavings');
        this.shavings.addComponent('render', { meshInstances: [new pc.MeshInstance(buildShavings().toMesh(app.graphicsDevice), shavingsMat)], castShadows: false, receiveShadows: true });
        this.root.addChild(this.shavings);

        // the hand auger (only while drilling): a steel shaft and spiral
        // blade, a T handle (leant back a little towards you, as you lean on it)
        piece(this.auger, 'cylinder', steel, [0, 0.55, 0], [0.035, 1.1, 0.035], true);
        piece(this.auger, 'cylinder', steel, [0, 1.1, 0], [0.025, 0.5, 0.025], true).setLocalEulerAngles(0, 0, 90);
        piece(this.auger, 'cylinder', red, [0, 0.1, 0], [0.13, 0.2, 0.13]);
        this.root.addChild(this.auger);

        // the ice rod, short and stiff: a cork handle in the hand, the reel
        // under it, the blank out to a red tip (down the hand joint's -y)
        piece(this.rod, 'cylinder', cork, [0, (ROD_ABOVE - 0.08) / 2, 0], [0.026, ROD_ABOVE + 0.08, 0.026], true);
        piece(this.rod, 'cylinder', black, [0, -0.08 - (ROD_BELOW - 0.08) / 2, 0], [0.009, ROD_BELOW - 0.08, 0.009], true);
        piece(this.rod, 'cylinder', red, [0, -ROD_BELOW + 0.012, 0], [0.011, 0.024, 0.011]);
        const reel = piece(this.rod, 'cylinder', steel, [0, -0.11, 0.045], [0.05, 0.022, 0.05], true);
        reel.setLocalEulerAngles(0, 0, 90);
        piece(this.rod, 'cylinder', black, [0, -0.11, 0.02], [0.008, 0.04, 0.008]).setLocalEulerAngles(90, 0, 0);
        this.rod.enabled = false;
        // the line, from the rod's tip down into the hole
        this.root.addChild(this.lineHolder);
        this.lineEntity = piece(this.lineHolder, 'cylinder', lineMat, [0, 0, -0.5], [0.0025, 1, 0.0025]);
        this.lineEntity.setLocalEulerAngles(-90, 0, 0);

        // an upturned bucket to sit on, behind the hole
        this.seated.push(piece(this.root, 'cylinder', bucketMat, [0, BUCKET_TOP / 2, BUCKET_Z], [0.29, BUCKET_TOP, 0.29], true));
        this.seated.push(piece(this.root, 'cylinder', bucketMat, [0, 0.012, BUCKET_Z], [0.33, 0.024, 0.33], true));
        // your skis and poles, stuck upright in the snow beside it
        const gear = looseGear();
        const stuck = (mesh: pc.Mesh, mat: pc.Material, x: number, y: number, z: number, lean: number, yaw: number) => {
            const e = new pc.Entity('Stuck in the snow');
            e.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, mat)], castShadows: true });
            e.setLocalPosition(x, y, z);
            e.setLocalEulerAngles(-90 + lean, yaw, 0);
            this.root.addChild(e);
            this.seated.push(e);
        };
        stuck(gear.ski, skiMaterial, 0.85, 0.68, BUCKET_Z - 0.35, 4, 80);
        stuck(gear.ski, skiMaterial, 0.97, 0.68, BUCKET_Z - 0.3, 6, 100);
        stuck(gear.pole, poleMaterial, 0.72, 0.47, BUCKET_Z - 0.05, 8, 20);
        stuck(gear.pole, poleMaterial, 0.8, 0.47, BUCKET_Z + 0.08, 10, -15);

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
        this.reeling = reeling;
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
                // (leant back towards you; turning as you crank the handle round)
                this.auger.setLocalEulerAngles(-22, this.time * 300, 0);
                this.hole.setLocalScale(0.18 * done, 0.01, 0.18 * done);
                const pile = Math.min(1, done * 1.3);
                this.shavings.setLocalScale(0.35 + 0.65 * pile, Math.max(0.01, pile), 0.35 + 0.65 * pile);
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
        this.root.setPosition(hx, this.ground.surfaceHeight(hx, hz), hz);
        this.root.setEulerAngles(0, player.heading, 0);
        this.root.enabled = true;
        this.showRod(false);
        this.auger.enabled = true;
        this.hole.setLocalScale(0.001, 0.01, 0.001);
        this.shavings.setLocalScale(0.2, 0.01, 0.2);
        // (skis and poles off and stuck in the snow; stood over the auger)
        plantGear(true);
        player.fishing = 'drill';
        player.fishReel = 0;
        this.stage = 'drill';
        this.time = 0;
        player.speed = 0;
    }

    private stop() {
        this.caught?.destroy();
        this.caught = null;
        this.stage = 'off';
        this.showRod(false);
        this.root.enabled = false;
        this.setHint('');
        plantGear(false);
        player.fishing = '';
        player.fishReel = 0;
    }

    // The rod in your hand (and you sat on the bucket), or put away
    private showRod(on: boolean) {
        if (on && this.rod.parent !== rodJoint()) {
            this.rod.parent?.removeChild(this.rod);
            rodJoint().addChild(this.rod);
            this.rod.setLocalPosition(0, 0, 0);
        }
        this.rod.enabled = on;
        this.lineHolder.enabled = on;
        if (on) player.fishing = 'sit';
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
        this.log.count = { ...this.log.count, [name]: (this.log.count?.[name] ?? 0) + 1 };
        saveFishLog(this.log);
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

    // The rod in your hand: its tip nods when a fish noses the bait, dips
    // on a bite and bends down with the line's pull; the line runs from
    // the tip down into the hole. Reeling, your left hand turns the reel
    private placeRod(dt: number) {
        if (!this.rod.enabled) return;
        this.twitch = Math.max(0, this.twitch - dt * (this.stage === 'wait' ? 2.5 : 0.5));
        const nod = this.stage === 'wait' ? Math.sin(this.time * 18) * this.twitch * 4
            : this.twitch * (9 + 3 * Math.sin(this.time * 25));
        // (a tip pulled down: the rod turned down about the hand)
        this.rod.setLocalEulerAngles(-nod, 0, 0);
        this.rod.getWorldTransform().transformPoint(new pc.Vec3(0, -ROD_BELOW, 0), this.tip);
        this.root.getWorldTransform().transformPoint(new pc.Vec3(0, 0.01, 0), this.holePoint);
        this.lineHolder.setPosition(this.tip);
        this.lineHolder.lookAt(this.holePoint);
        const length = Math.max(0.01, this.tip.distance(this.holePoint));
        this.lineEntity.setLocalPosition(0, 0, -length / 2);
        this.lineEntity.setLocalScale(0.0025, length, 0.0025);
        this.reel = approach(this.reel, this.stage === 'fight' && this.reeling ? 1 : 0, dt * 6);
        player.fishReel = this.reel;
    }
}

function approach(value: number, target: number, step: number): number {
    return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}

// The drilled ice round the hole: a low, uneven heap (thrown out further
// to one side, as the auger's blade throws it), wet grey-blue slush at
// the hole's edge turning white further out, with loose angular chips
// lying on it
function buildShavings(): MeshBuilder {
    const m = new MeshBuilder();
    const R0 = 0.095, R1 = 0.55, ROWS = 16, COLUMNS = 96;
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    // the pile is thrown more to one side, with a soft, slightly lumpy outline
    const side = (a: number) => 0.62 + 0.38 * Math.cos(a - 0.7) + 0.06 * Math.sin(a * 3 + 1.3) + 0.03 * Math.sin(a * 7 + 0.4);
    // small lumps that don't line up with the hole (no spokes)
    const lumps = (x: number, z: number) =>
        0.5 * Math.sin(x * 31 + z * 17) + 0.3 * Math.sin(-x * 23 + z * 41 + 1.1) + 0.2 * Math.sin(x * 57 - z * 33 + 2.3);
    const heightAt = (t: number, a: number, x: number, z: number) =>
        0.04 * side(a) * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.6)), 1.6) * (0.85 + 0.15 * lumps(x, z));
    const point = (t: number, a: number): [number, number, number] => {
        const radius = R0 + (R1 * side(a) - R0) * t;
        const x = Math.cos(a) * radius, z = Math.sin(a) * radius;
        return [x, heightAt(t, a, x, z) + 0.003, z];
    };
    m.addSurface(ROWS, COLUMNS, (r, c) => point(r / ROWS, (c / COLUMNS) * Math.PI * 2), {
        wrap: true, facing: [0, 1, 0],
        color: (r, c) => {
            // wet, grey slush by the hole; dry, white shavings further out
            const t = r / ROWS, wet = 1 - Math.min(1, t / 0.3);
            const [x, , z] = point(t, (c / COLUMNS) * Math.PI * 2);
            const v = 0.96 + 0.04 * lumps(x * 1.7, z * 1.7);
            return [(214 - 95 * wet) * v, (220 - 88 * wet) * v, (230 - 80 * wet) * v];
        }
    });
    // loose flakes of ice: small, thin, lying roughly flat, most of them near the hole
    const chip = new MeshBuilder();
    chip.addRoundedBox([0, 0, 0], [1, 1, 1], 0.2, [222, 228, 236]);
    const wetChip = new MeshBuilder();
    wetChip.addRoundedBox([0, 0, 0], [1, 1, 1], 0.2, [140, 152, 166]);
    const at = new pc.Mat4(), q = new pc.Quat(), pos = new pc.Vec3(), size = new pc.Vec3();
    for (let i = 0; i < 160; i++) {
        const a = random() * Math.PI * 2, t = 0.05 + Math.pow(random(), 1.6) * 1.0;
        const [x, y, z] = point(Math.min(1, t), a);
        const out = t > 1 ? 1 + (t - 1) * 0.6 : 1;
        pos.set(x * out, y + 0.002, z * out);
        q.setFromEulerAngles(random() * 30 - 15, random() * 360, random() * 30 - 15);
        const s = 0.004 + random() * 0.008;
        size.set(s * (1 + random()), s * (0.15 + random() * 0.15), s * (0.7 + random()));
        at.setTRS(pos, q, size);
        m.append(t < 0.2 ? wetChip : chip, at);
    }
    return m;
}
