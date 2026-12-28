import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { isMenuOpen } from '../menu';
import { showTrick } from '../hud';
import { earn } from '../career';
import { pointOnLine, type Line, type Person, type ResortSkiers } from './resortSkiers.ts';
import type { ResortGround } from './resortGround.ts';
import type { Place } from './villageData.ts';

// --------------------------------------------------
// PEOPLE WHO NEED A HAND
// Now and then, as you ski a piste, someone a little way ahead needs
// help: a line at the top of the screen says who and points the way.
// Stop beside them and press ENTER to help (or just ski on: they ask
// someone else). Three kinds, as happens on a real mountain:
//   • a LOST CHILD, separated from their ski school: they follow you
//     down to the lift where the class meets and their mum or dad waits
//   • a TOURIST who can't find the restaurant they're meeting friends
//     at: they follow you there
//   • a DROPPED GLOVE: it fell off further down the piste; find it and
//     bring it to its owner, who waits at the bottom
// Whoever follows you skis after you: straight at you when you're close
// (a few metres behind), along your tracks further back (smoothed: they
// don't copy every wiggle). They speed up to catch up, but go too fast
// for too long and they fall behind (lose them and it's over), and they
// can't come on a lift with you. A small reward in money and reputation.
// --------------------------------------------------

const FIRST_AFTER = 40;             // seconds of skiing before the first one
const EVERY = [70, 140];            // seconds of skiing between them (at random in between)
const AHEAD = [140, 260];           // metres down the piste from you that they stand
const NOTICE = 250;                 // metres: the line at the top shows them this close
const IGNORED = 450;                // metres: skied past (or away) this far: they've gone
const WAITS = 200;                  // seconds they wait for someone
const HELP_REACH = 9;               // metres from them to press ENTER
const FOLLOW_GAP = 5;               // metres behind you that they follow
const SLOW_DOWN = 60;               // metres behind: "slow down"
const LOST = 220;                   // metres behind: lost
const KID_SPEED = 9;                // m/s (a child on skis)
const TOURIST_SPEED = 12;           // m/s
const KID_TOP = 17;                 // m/s: as fast as they'll go to catch up with you
const TOURIST_TOP = 22;
const CATCH_UP_RATE = 0.2;          // m/s faster for every metre further behind than ...
const CLOSE = 14;                   // ... this
const DIRECT = 45;                  // metres: closer than this they ski straight at you
const LOOK_AHEAD = 15;              // metres along your tracks they aim (further back)
const ARRIVE = 28;                  // metres from where they're going
const GLOVE_REACH = 4;              // metres from the glove to pick it up
const OWNER_REACH = 10;

type Kind = 'child' | 'tourist' | 'glove';
type Step = 'waiting' | 'follow' | 'find' | 'return' | 'done';

interface Spot { name: string; x: number; z: number }

interface Encounter {
    kind: Kind;
    step: Step;
    who: Person;                    // the one who asked
    other: Person | null;           // child: the parent waiting
    to: Spot;                       // where to go
    glove: pc.Entity | null;
    clock: number;                  // seconds since it started (waiting) / since done
    reward: [number, number];       // CHF, reputation
    // your tracks, for whoever follows you
    trail: { x: number; z: number; d: number }[];
    trailLength: number;
    at: number;                     // how far along your tracks they are
}

export class Encounters {
    private readonly ground: ResortGround;
    private readonly skiers: ResortSkiers;
    private readonly restaurants: Spot[] = [];
    private readonly liftBottoms: Spot[] = [];
    private current: Encounter | null = null;
    private skiing = FIRST_AFTER;   // seconds of skiing until the next one
    private enter = false;
    private lastX = NaN; private lastZ = NaN;
    private readonly hud: HTMLDivElement;
    private shownHud = '';
    private readonly beacon: pc.Entity;
    private readonly gloveMaterial: pc.StandardMaterial;
    private people = 0;

    constructor(ground: ResortGround, skiers: ResortSkiers, places: Place[]) {
        this.ground = ground;
        this.skiers = skiers;
        // the restaurants and huts up on the mountain, by a piste
        for (const place of places) {
            if (!place.name || !['hut', 'restaurant'].includes(place.kind)) continue;
            const [x, z] = place.point;
            if (this.byPiste(x, z)) this.restaurants.push({ name: place.name, x, z });
        }
        // the lifts' bottom stations (where ski-school classes meet)
        for (const lift of ground.resort.lifts) {
            if (lift.underground || lift.points.length < 2 || !lift.name) continue;
            // (not one that's closed down for good)
            if (/stillgelegt|disused|abandoned|dismantled/i.test(lift.name)) continue;
            const a = lift.points[0], b = lift.points[lift.points.length - 1];
            const low = ground.surfaceHeight(a[0], a[1]) <= ground.surfaceHeight(b[0], b[1]) ? a : b;
            this.liftBottoms.push({ name: lift.name, x: low[0], z: low[1] });
        }

        this.hud = document.createElement('div');
        this.hud.className = 'job-hud';
        (document.querySelector('#topSlot') ?? document.querySelector('#hud')!).appendChild(this.hud);

        // a column of light over where to go (as for the jobs)
        const material = new pc.StandardMaterial();
        material.diffuse = new pc.Color(0, 0, 0);
        material.emissive = new pc.Color(0.45, 0.85, 1);
        material.blendType = pc.BLEND_ADDITIVE;
        material.opacity = 0.5;
        material.depthWrite = false;
        material.cull = pc.CULLFACE_NONE;
        material.update();
        this.beacon = new pc.Entity('Encounter beacon');
        this.beacon.addComponent('render', { type: 'cylinder', material, castShadows: false, receiveShadows: false });
        this.beacon.enabled = false;
        app.root.addChild(this.beacon);

        this.gloveMaterial = new pc.StandardMaterial();
        this.gloveMaterial.diffuse = new pc.Color(0.75, 0.08, 0.06);
        this.gloveMaterial.gloss = 0.3;
        this.gloveMaterial.update();

        window.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.repeat && !isMenuOpen()) this.enter = true;
        });
        console.log(`ALPINE: encounters: ${this.restaurants.length} restaurants to guide to, ${this.liftBottoms.length} lifts where classes meet`);
    }

    private byPiste(x: number, z: number): boolean {
        for (let r = 0; r <= 40; r += 20) {
            for (let k = 0; k < (r ? 8 : 1); k++) {
                const a = k / 8 * Math.PI * 2;
                if (this.ground.pisteHit(x + Math.cos(a) * r, z + Math.sin(a) * r)) return true;
            }
        }
        return false;
    }

    // Someone you're helping right now (the jobs and races wait)
    get busy(): boolean {
        return this.current !== null && this.current.step !== 'waiting' && this.current.step !== 'done';
    }

    // For the maps: where to go
    mapTarget(): { x: number; z: number } | null {
        const e = this.current;
        if (!e || e.step === 'done') return null;
        if (e.step === 'waiting') return { x: e.who.x, z: e.who.z };
        if (e.step === 'find' && e.glove) { const p = e.glove.getPosition(); return { x: p.x, z: p.z }; }
        return { x: e.to.x, z: e.to.z };
    }

    // `blocked`: a race, a job or a rescue is on (nobody asks then, and
    // someone only waiting gives up)
    update(dt: number, blocked: boolean) {
        const enter = this.enter;
        this.enter = false;
        // (a jump: a teleport from the map, a taxi, the heli...)
        const moved = Number.isNaN(this.lastX) ? 0 : Math.hypot(player.x - this.lastX, player.z - this.lastZ);
        this.lastX = player.x; this.lastZ = player.z;
        const jumped = moved > 40;

        const e = this.current;
        if (!e) {
            this.setHud('');
            this.beacon.enabled = false;
            const onSkis = !player.riding && !player.onFoot && !player.airborne && !player.gliding && !player.wingsuit &&
                !player.climbing && !player.indoors && !player.akja && !player.skiJumper && player.speed > 3;
            if (blocked || !onSkis) return;
            this.skiing -= dt;
            if (this.skiing <= 0) {
                this.skiing = 8;        // (nowhere suitable: try again soon)
                if (this.start()) this.skiing = EVERY[0] + Math.random() * (EVERY[1] - EVERY[0]);
            }
            return;
        }

        e.clock += dt;
        switch (e.step) {
            case 'waiting': this.waiting(e, dt, enter, blocked); break;
            case 'follow': this.follow(e, dt, jumped); break;
            case 'find': this.find(e, dt); break;
            case 'return': this.giveBack(e, dt); break;
            case 'done': this.done(e, dt); break;
        }
        if (this.current) this.showHud(this.current);
    }

    // ---------- Someone asks ----------

    private start(): boolean {
        // the piste you're on
        let best: { line: Line; d: number } | null = null, bestGap = Infinity;
        for (const line of this.skiers.pisteLines) {
            if (player.x < line.minX - 60 || player.x > line.maxX + 60 || player.z < line.minZ - 60 || player.z > line.maxZ + 60) continue;
            const { points, along, halves } = line.path;
            for (let i = 0; i < points.length; i++) {
                const gap = Math.hypot(points[i][0] - player.x, points[i][1] - player.z) - halves[i];
                if (gap < bestGap) { bestGap = gap; best = { line, d: along[i] }; }
            }
        }
        if (!best || bestGap > 15) return false;
        const { line } = best;
        const ahead = AHEAD[0] + Math.random() * (AHEAD[1] - AHEAD[0]);
        const d = best.d + line.downhill * ahead;
        const bottom = line.downhill === 1 ? line.length : 0;
        const left = (bottom - d) * line.downhill;       // metres of piste below them
        if (left < 40 || d < 0 || d > line.length) return false;
        const p = pointOnLine(line.path, d);
        const side = Math.random() < 0.5 ? -1 : 1;
        // (at the side of the piste, out of the way)
        const x = p.x - p.dirZ * side * p.half * 0.8, z = p.z + p.dirX * side * p.half * 0.8;
        const height = this.ground.surfaceHeight(x, z);
        const upHill = Math.atan2(-p.dirX * line.downhill, -p.dirZ * line.downhill) * 180 / Math.PI;

        // what's possible here
        const below = (s: Spot, from: number, to: number) => {
            const far = Math.hypot(s.x - x, s.z - z);
            return far > from && far < to && this.ground.surfaceHeight(s.x, s.z) < height - 30;
        };
        const nearest = (list: Spot[], from: number, to: number) => {
            let found: Spot | null = null, most = Infinity;
            for (const s of list) {
                const far = Math.hypot(s.x - x, s.z - z);
                if (far < most && below(s, from, to)) { most = far; found = s; }
            }
            return found;
        };
        const lift = nearest(this.liftBottoms, 250, 2500);
        const restaurant = nearest(this.restaurants, 250, 2200);
        const kinds: Kind[] = [];
        if (lift) kinds.push('child');
        if (restaurant) kinds.push('tourist');
        if (left > 260) kinds.push('glove');
        if (!kinds.length) return false;
        const kind = kinds[Math.floor(Math.random() * kinds.length)];

        const who = kind === 'child' ? this.skiers.makeKid(this.people++) : this.skiers.makeAdult(this.people++ + 3);
        who.snap(x, z, upHill);
        who.root.enabled = true;
        who.place(this.ground, 0);
        let to: Spot, reward: [number, number];
        if (kind === 'child') {
            to = lift!;
            reward = [120, 70];
        } else if (kind === 'tourist') {
            to = restaurant!;
            reward = [80, 40];
        } else {
            const end = pointOnLine(line.path, bottom);
            to = { name: line.shape.info.name || 'the piste', x: end.x, z: end.z };
            reward = [50, 30];
        }
        this.current = { kind, step: 'waiting', who, other: null, to, glove: null, clock: 0, reward, trail: [], trailLength: 0, at: 0 };
        // (the glove: further down, just off the side of the piste)
        if (kind === 'glove') {
            const g = pointOnLine(line.path, d + line.downhill * (110 + Math.random() * 100));
            const out = g.half + 3;
            this.current.glove = this.makeGlove(g.x - g.dirZ * side * out, g.z + g.dirX * side * out);
        }
        return true;
    }

    private makeGlove(x: number, z: number): pc.Entity {
        const glove = new pc.Entity('Dropped glove');
        glove.addComponent('render', { type: 'box', material: this.gloveMaterial, castShadows: true });
        glove.setLocalScale(0.11, 0.05, 0.24);
        glove.setPosition(x, this.ground.surfaceHeight(x, z) + this.ground.drawnLift(x, z) + 0.02, z);
        glove.setEulerAngles(0, Math.random() * 360, 8);
        glove.enabled = false;
        app.root.addChild(glove);
        return glove;
    }

    private waiting(e: Encounter, dt: number, enter: boolean, blocked: boolean) {
        e.who.place(this.ground, dt);
        const far = Math.hypot(e.who.x - player.x, e.who.z - player.z);
        if (blocked || far > IGNORED || e.clock > WAITS) { this.clear(); return; }
        if (far < HELP_REACH && player.speed < 3 && enter && !player.riding) this.accept(e);
    }

    private accept(e: Encounter) {
        e.clock = 0;
        if (e.kind === 'glove') {
            showTrick('"I DROPPED MY GLOVE DOWN THERE! I\'LL WAIT AT THE BOTTOM"', 4);
            e.step = 'find';
            e.glove!.enabled = true;
            // they ski on down to wait
            e.who.snap(e.to.x, e.to.z, 0);
            e.who.place(this.ground, 0);
            return;
        }
        if (e.kind === 'child') {
            showTrick(`"I LOST MY SKI SCHOOL! THEY MEET AT ${e.to.name.toUpperCase()}"`, 4);
            // mum or dad waits there
            const parent = this.skiers.makeAdult(this.people++);
            const a = Math.random() * Math.PI * 2;
            parent.snap(e.to.x + Math.cos(a) * 8, e.to.z + Math.sin(a) * 8, 0);
            parent.root.enabled = true;
            parent.place(this.ground, 0);
            e.other = parent;
        } else {
            showTrick(`"HOW DO I GET TO ${e.to.name.toUpperCase()}? CAN I FOLLOW YOU?"`, 4);
        }
        e.step = 'follow';
        // your tracks start where they stand
        e.trail = [{ x: e.who.x, z: e.who.z, d: 0 }];
        e.trailLength = 0;
        e.at = 0;
        this.addTrail(e, player.x, player.z);
    }

    // ---------- Someone following you ----------

    private follow(e: Encounter, dt: number, jumped: boolean) {
        if (player.riding || player.onCarpet || player.towed >= 0 || jumped) {
            this.fail(e.kind === 'child' ? 'YOU LEFT THE CHILD BEHIND' : 'YOU LEFT THEM BEHIND');
            return;
        }
        this.addTrail(e, player.x, player.z);
        const who = e.who;
        const apart = Math.hypot(player.x - who.x, player.z - who.z);
        // faster the further behind they are (close by: your pace)
        const base = e.kind === 'child' ? KID_SPEED : TOURIST_SPEED, top = e.kind === 'child' ? KID_TOP : TOURIST_TOP;
        const speed = Math.min(top, Math.max(base + Math.max(0, apart - CLOSE) * CATCH_UP_RATE, apart < CLOSE ? Math.min(top, player.speed) : 0));
        // how far along your tracks they are: the nearest point of them, a
        // little further on than before
        let best = Infinity;
        for (const p of e.trail) {
            if (p.d < e.at - 5 || p.d > e.at + 80) continue;
            const d = Math.hypot(p.x - who.x, p.z - who.z);
            if (d < best) { best = d; e.at = Math.max(e.at, p.d); }
        }
        if (!who.updateDown(dt) && who.standing >= 1) {
            let target: { x: number; z: number };
            if (apart < DIRECT) {
                // close: a few metres behind you
                const rad = player.heading * Math.PI / 180;
                target = { x: player.x - Math.sin(rad) * FOLLOW_GAP, z: player.z - Math.cos(rad) * FOLLOW_GAP };
            } else {
                target = this.trailPoint(e, Math.min(e.at + LOOK_AHEAD, e.trailLength - FOLLOW_GAP));
            }
            // (right behind you already: they stop, rather than turn on the spot)
            const there = Math.hypot(target.x - who.x, target.z - who.z) < 1.5 || apart < FOLLOW_GAP - 1;
            if (there) who.moveTo(who.x, who.z, dt, 0);       // (standing: slowing to a stop, facing the same way)
            else who.moveTo(target.x, target.z, dt, speed);
        }
        who.place(this.ground, dt);
        // (forget the tracks behind them)
        while (e.trail.length > 2 && e.trail[1].d < e.at - 2) e.trail.shift();
        // ski into them and they fall over
        if (player.speed > 2.5 && !player.airborne && who.down <= 0 && who.standing >= 1 &&
            Math.hypot(who.x - player.x, who.z - player.z) < who.radius) {
            const rad = player.heading * Math.PI / 180;
            who.knock(Math.sin(rad) * player.speed, Math.cos(rad) * player.speed);
            player.speed *= 0.85;
            e.reward[0] = Math.round(e.reward[0] * 0.6 / 5) * 5;
            showTrick('CAREFUL! YOU KNOCKED THEM OVER · SMALLER TIP', 2.5);
        }
        if (apart > LOST) {
            this.fail(e.kind === 'child' ? 'YOU LOST THE CHILD' : 'YOU LOST THEM');
            return;
        }
        // there, with them
        if (Math.hypot(who.x - e.to.x, who.z - e.to.z) < ARRIVE && Math.hypot(player.x - e.to.x, player.z - e.to.z) < ARRIVE + 15) {
            const [chf, rep] = e.reward;
            earn(chf, rep, e.kind === 'child' ? 'CHILD BACK WITH THEIR FAMILY' : `TOURIST GUIDED TO ${e.to.name.toUpperCase()}`);
            showTrick(e.kind === 'child' ? '"THANK YOU SO MUCH!"' : '"THANKS! HERE, HAVE A TIP"', 3);
            e.step = 'done';
            e.clock = 0;
        }
    }

    private addTrail(e: Encounter, x: number, z: number) {
        const last = e.trail[e.trail.length - 1];
        const step = Math.hypot(x - last.x, z - last.z);
        if (step < 0.8) return;
        e.trailLength += step;
        e.trail.push({ x, z, d: e.trailLength });
    }

    private trailPoint(e: Encounter, d: number): { x: number; z: number } {
        const t = e.trail;
        if (d <= t[0].d) return t[0];
        for (let i = 1; i < t.length; i++) {
            if (t[i].d >= d) {
                const k = (d - t[i - 1].d) / ((t[i].d - t[i - 1].d) || 1);
                return { x: t[i - 1].x + (t[i].x - t[i - 1].x) * k, z: t[i - 1].z + (t[i].z - t[i - 1].z) * k };
            }
        }
        return t[t.length - 1];
    }

    // ---------- The glove ----------

    private find(e: Encounter, dt: number) {
        e.who.place(this.ground, dt);
        const p = e.glove!.getPosition();
        if (Math.hypot(p.x - player.x, p.z - player.z) < GLOVE_REACH && player.speed < 8) {
            e.glove!.enabled = false;
            e.step = 'return';
            showTrick('GOT THE GLOVE! BRING IT DOWN TO ITS OWNER', 3);
        }
    }

    private giveBack(e: Encounter, dt: number) {
        e.who.place(this.ground, dt);
        if (Math.hypot(e.who.x - player.x, e.who.z - player.z) < OWNER_REACH && player.speed < 5) {
            const [chf, rep] = e.reward;
            earn(chf, rep, 'GLOVE RETURNED');
            showTrick('"MY GLOVE! THANK YOU!"', 3);
            e.step = 'done';
            e.clock = 0;
        }
    }

    // ---------- After ----------

    // (they stay a few seconds: the child skis over to their parent)
    private done(e: Encounter, dt: number) {
        if (e.other) e.who.moveTo(e.other.x, e.other.z, dt, 2);
        e.who.place(this.ground, dt);
        e.other?.place(this.ground, dt);
        if (e.clock > 8 || Math.hypot(e.who.x - player.x, e.who.z - player.z) > 200) this.clear();
    }

    private fail(message: string) {
        showTrick(message, 3);
        this.clear();
    }

    // Gone (a race or a job started, or it's over)
    clear() {
        const e = this.current;
        if (!e) return;
        e.who.remove();
        e.other?.remove();
        e.glove?.destroy();
        this.current = null;
        this.setHud('');
        this.beacon.enabled = false;
    }

    // ---------- The line at the top of the screen ----------

    private showHud(e: Encounter) {
        let title: string, objective: string, target: { x: number; z: number } | null;
        let warn = false;
        switch (e.step) {
            case 'waiting': {
                const near = Math.hypot(e.who.x - player.x, e.who.z - player.z);
                if (near > NOTICE) { this.setHud(''); this.beacon.enabled = false; return; }
                title = 'SOMEONE NEEDS HELP';
                objective = (e.kind === 'child' ? 'A little kid alone by the piste, crying'
                    : e.kind === 'tourist' ? 'A lost tourist waving at you' : 'A skier waving at you, one glove missing')
                    + (near < HELP_REACH ? (player.speed < 3 ? ' · ENTER: help' : ' · stop to help') : '');
                target = { x: e.who.x, z: e.who.z };
                break;
            }
            case 'follow': {
                const behind = Math.hypot(player.x - e.who.x, player.z - e.who.z);
                warn = behind > SLOW_DOWN;
                title = e.kind === 'child' ? 'LOST CHILD' : 'LOST TOURIST';
                objective = warn ? 'Slow down! They can\'t keep up'
                    : e.kind === 'child' ? `Take them to their ski school at ${e.to.name}` : `Show them the way to ${e.to.name}`;
                target = e.to;
                break;
            }
            case 'find':
                title = 'LOST GLOVE';
                objective = 'Find the red glove, just off the side of the piste';
                target = this.mapTarget();
                break;
            case 'return':
                title = 'LOST GLOVE';
                objective = `Bring it to its owner at the bottom of ${e.to.name}`;
                target = { x: e.who.x, z: e.who.z };
                break;
            default:
                this.setHud('');
                this.beacon.enabled = false;
                return;
        }
        const { x, z } = target!;
        const d = Math.hypot(x - player.x, z - player.z);
        const far = d >= 1000 ? `${(d / 1000).toFixed(1)} KM` : `${d > 100 ? Math.round(d / 10) * 10 : Math.round(d)} M`;
        this.setHud(`<div class="job-hud-title">${escape(title)}</div>
            <div class="job-hud-objective${warn ? ' warn' : ''}">${escape(objective.toUpperCase())}</div>
            <div class="job-hud-distance"><span class="job-arrow">▲</span> ${far}</div>`);
        const angle = Math.atan2(x - player.x, z - player.z) - player.heading * Math.PI / 180;
        const arrow = this.hud.querySelector<HTMLSpanElement>('.job-arrow');
        if (arrow) arrow.style.transform = `rotate(${(-angle * 180 / Math.PI).toFixed(1)}deg)`;
        // the column of light (not over someone close by: you can see them;
        // over the glove until you're on it: it's small)
        this.beacon.enabled = d > (e.step === 'find' ? 3 : 25);
        if (this.beacon.enabled) {
            const y = this.ground.surfaceHeight(x, z);
            this.beacon.setPosition(x, y + 40, z);
            this.beacon.setLocalScale(1.2, 80, 1.2);
        }
    }

    private setHud(html: string) {
        if (html === this.shownHud) return;
        this.shownHud = html;
        this.hud.innerHTML = html;
        this.hud.classList.toggle('open', !!html);
    }

    // For tests: someone asks now (false: nowhere suitable here)
    test(): boolean {
        this.clear();
        return this.start();
    }
    get state(): { kind: Kind; step: Step; to: string } | null {
        const e = this.current;
        return e ? { kind: e.kind, step: e.step, to: e.to.name } : null;
    }
}

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}
