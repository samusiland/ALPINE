import * as pc from 'playcanvas';
import { app } from '../engine';
import type { RGB } from '../meshBuilder';
import { player } from '../player';
import { settings } from '../settings';
import { carrying, standing, walking, HAIRS, SKINS, STRIDE, type Dress } from './figure.ts';
import { Body, flipbook, peopleMaterial } from './people.ts';
import { applyMountainLight } from './terrainMaterial.ts';
import { roomAt, roomBeside, roundStreet, type Room } from './keepOut.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';
import type { Street } from './villageData.ts';

// --------------------------------------------------
// PEOPLE IN THE VILLAGE
// Walkers on the streets: tourists in winter coats and hats, some with
// their skis on the shoulder on the way to the lifts, children. Each
// one follows a real street; where streets meet they pick another one,
// sometimes they stop to look in a shop window, and they step aside
// for you.
//
// They live all over the village (hundreds of them), but only the
// nearest are drawn (people.ts: near you their joints really move). The
// others still walk about, unseen, so whichever street you turn into,
// there are people on it.
// --------------------------------------------------

// How many, for each step of the menu's "Other skiers" slider: everybody
// in the village, and how many of the nearest of them are drawn
const CROWDS = [0, 150, 320, 500, 700, 900, 1100];
const DRAWN = [0, 40, 70, 100, 140, 180, 220];
const WALK_KINDS = new Set(['pedestrian', 'living_street', 'residential', 'unclassified', 'service', 'footway', 'steps']);
const NEAR_VILLAGE = 1400;          // metres: further than this from the village, nobody is drawn
const DRAW_RANGE = 260;             // metres from the camera: further than this, nobody is drawn
const SORT_EVERY = 0.5;             // seconds between working out who is nearest
const NETWORK_REACH = 1500;         // metres from the village's middle: streets further out are left out
const JOIN = 3;                     // metres: street ends this close are joined

// ---------- WHAT THEY WEAR ----------

const COATS: RGB[] = [[28, 32, 44], [34, 34, 38], [150, 28, 30], [176, 140, 98], [60, 70, 50], [230, 230, 226], [40, 70, 120], [110, 60, 40], [200, 120, 30], [70, 110, 100], [160, 150, 140]];
const TROUSERS: RGB[] = [[36, 44, 66], [30, 30, 34], [60, 55, 50], [150, 130, 105], [50, 60, 84], [44, 46, 52]];
const HATS: RGB[] = [[180, 30, 35], [40, 40, 44], [235, 232, 225], [40, 80, 150], [120, 100, 80], [220, 170, 40]];
const SKIS: RGB[] = [[230, 180, 20], [40, 40, 44], [200, 40, 40], [240, 240, 240], [40, 110, 200]];
const SHOES: RGB[] = [[70, 48, 34], [38, 36, 36], [120, 84, 52], [60, 60, 66]];

const pick = <T>(list: T[], random: () => number): T => list[Math.floor(random() * list.length) % list.length];

// Somebody dressed for a walk through the village
export function villageDress(random: () => number, kid = false, carrySkis = true): Dress {
    const jacket = pick(COATS, random), hat = random(), coat = !kid && random() < 0.35, trim = pick(HATS, random);
    const carry = carrySkis && !kid && !coat && random() < 0.35 ? pick(SKIS, random) : undefined;
    const hairCut = pick<Dress['hairCut']>(['short', 'long', 'tail', 'short'], random);
    return {
        jacket, pants: pick(TROUSERS, random), trim, cut: coat ? 'plain' : pick<Dress['cut']>(['plain', 'plain', 'yoke', 'low'], random),
        fit: 0.78 + random() * 0.1, short: 0.5 + random() * 0.5, coat,
        hat: hat < 0.5 ? 'beanie' : hat < 0.6 ? 'cap' : hat < 0.7 ? 'hood' : 'none', hatColor: hat >= 0.6 && hat < 0.7 ? jacket : pick(HATS, random),
        eyes: random() < 0.35 ? 'sunglasses' : 'bare', scarf: random() < 0.4 ? pick(HATS, random) : undefined,
        skin: pick(SKINS, random), hair: pick(HAIRS, random), hairCut, beard: !kid && hairCut === 'short' && random() < 0.4,
        gloves: random() < 0.6 ? [32, 32, 36] : null, feet: carry ? 'boots' : 'shoes', bootColor: carry ? undefined : pick(SHOES, random),
        poles: false, carry, pack: !coat && !carry && random() < 0.25 ? pick(COATS, random) : undefined
    };
}

// (a set of them, shared by everybody in the village and the race fans;
// the last few are children's)
const ADULTS = 22, KIDS = 5;
let wardrobe: Dress[] | null = null;
export function someone(random: () => number, kid: boolean): Dress {
    if (!wardrobe) {
        let s = 4711;
        const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
        wardrobe = Array.from({ length: ADULTS + KIDS }, (_, i) => villageDress(r, i >= ADULTS));
    }
    return wardrobe[kid ? ADULTS + Math.floor(random() * KIDS) : Math.floor(random() * ADULTS)];
}
const PAGES = 8;                    // (the walk, seen from far away: this many shapes)

// ---------- THE STREETS AS A NETWORK ----------

export interface Way { points: Point[]; along: number[]; length: number; width: number; busy: number }
// ...and one people wander along (keepOut.ts)
export interface OpenWay extends Way { room: Room }

// (also used by the taxis and carriages, with their own kinds of street.
// `half`: half as wide as what goes along them, plus a little: how near a
// wall they get)
export function buildNetwork(streets: Street[], middle: Point, kinds = WALK_KINDS, minWidth = 0, half = 0.45) {
    const ways: OpenWay[] = [];
    for (const s of streets) {
        if (!kinds.has(s.kind) || s.width < minWidth || s.points.length < 2) continue;
        // (only this village: not the far side of the mountain)
        if (!s.points.some(([x, z]) => Math.hypot(x - middle[0], z - middle[1]) < NETWORK_REACH)) continue;
        const points = roundStreet(s.points, half);
        const along = [0];
        for (let i = 1; i < points.length; i++) {
            along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
        }
        const length = along[along.length - 1];
        if (length < 3) continue;
        const [mx, mz] = s.points[Math.floor(s.points.length / 2)];
        // busier: the pedestrian streets, and nearer the middle of the village
        const centre = Math.max(0.15, 1 - Math.hypot(mx - middle[0], mz - middle[1]) / 900);
        const busy = length * centre * (s.kind === 'pedestrian' ? 4 : 1) * (s.name === 'Bahnhofstrasse' ? 3 : 1);
        ways.push({ points, along, length, width: s.width, busy, room: roomBeside(points, along, s.width, half) });
    }
    // which ways meet at each end
    const ends = new Map<string, { way: number; atStart: boolean }[]>();
    const keyOf = ([x, z]: Point) => `${Math.round(x / JOIN)},${Math.round(z / JOIN)}`;
    ways.forEach((w, i) => {
        for (const atStart of [true, false]) {
            const p = atStart ? w.points[0] : w.points[w.points.length - 1];
            const key = keyOf(p);
            const list = ends.get(key);
            if (list) list.push({ way: i, atStart }); else ends.set(key, [{ way: i, atStart }]);
        }
    });
    // (a street can also meet another in its middle: OSM splits them there,
    // so its ends are enough)
    return { ways, ends, keyOf };
}


// ---------- ONE WALKER ----------

class Walker {
    body: Body | null = null;       // (made when first seen from near enough)
    pages: pc.Mesh[] = [];
    shown = false;
    readonly dress: Dress;
    readonly scale: number;
    way = 0;
    forward = true;
    distance = 0;
    side = 0;               // metres right of the centre line
    speed = 1.3;
    pace = 0;               // current speed (eases in and out)
    pause = 0;              // seconds standing still
    phase = Math.random() * Math.PI * 2;
    look = 0;               // which way they look (degrees)
    x = 0; z = 0; heading = 0;
    dodge = 0;              // stepping aside for the player
    constructor(dress: Dress, scale: number) { this.dress = dress; this.scale = scale; }
}

export class VillagePeople {
    private readonly ground: ResortGround;
    private readonly middle: Point;
    private readonly ways: OpenWay[];
    private readonly ends: Map<string, { way: number; atStart: boolean }[]>;
    private readonly keyOf: (p: Point) => string;
    private readonly cumulative: number[] = [];
    private walkers: Walker[] = [];
    private sortClock = 0;
    private shownLevel = -1;
    private readonly random = (() => { let s = 99; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

    constructor(ground: ResortGround, macro: MacroMaps, streets: Street[], middle: Point) {
        this.ground = ground;
        this.middle = middle;
        const network = buildNetwork(streets, middle);
        this.ways = network.ways;
        this.ends = network.ends;
        this.keyOf = network.keyOf;
        let total = 0;
        for (const w of this.ways) this.cumulative.push(total += w.busy);

        applyMountainLight(peopleMaterial, macro);
    }

    // A busy street at random (busier ones more often)
    private randomWay(): number {
        const total = this.cumulative[this.cumulative.length - 1];
        const t = this.random() * total;
        let lo = 0, hi = this.cumulative.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (this.cumulative[mid] < t) lo = mid + 1; else hi = mid;
        }
        return lo;
    }

    private putSomewhere(w: Walker) {
        for (let k = 0; k < 8; k++) {
            w.way = this.randomWay();
            w.distance = this.random() * this.ways[w.way].length;
            if (roomAt(this.ways[w.way], w.distance, 0).open) break;
        }
    }

    // The crowd for the slider's level: everybody somewhere in the village
    private rebuild(level: number) {
        this.shownLevel = level;
        for (const w of this.walkers) { w.body?.free(); w.body?.entity.destroy(); }
        this.walkers = [];
        this.sortClock = 0;
        const count = this.ways.length ? CROWDS[level] : 0;
        for (let i = 0; i < count; i++) {
            const kid = this.random() < 0.15;
            const w = new Walker(someone(this.random, kid), kid ? 0.66 + this.random() * 0.1 : 0.94 + this.random() * 0.1);
            w.forward = this.random() < 0.5;
            this.putSomewhere(w);
            w.side = (this.random() - 0.5) * Math.max(0, this.ways[w.way].width - 1);
            w.speed = 1.05 + this.random() * 0.4;
            this.walkers.push(w);
        }
        console.log(`ALPINE: ${count} people in the village, the nearest ${DRAWN[level]} drawn`);
    }

    // Who's drawn: the nearest ones
    private assign(camera: pc.Vec3) {
        const near: { w: Walker; d: number }[] = [];
        for (const w of this.walkers) {
            const d = Math.hypot(w.x - camera.x, w.z - camera.z);
            if (d < DRAW_RANGE) near.push({ w, d });
        }
        near.sort((a, b) => a.d - b.d);
        const wanted = new Set(near.slice(0, DRAWN[this.shownLevel]).map(n => n.w));
        for (const w of this.walkers) {
            const show = wanted.has(w);
            if (show === w.shown) continue;
            w.shown = show;
            if (show && !w.body) {
                const { dress } = w;
                w.pages = flipbook(dress, 'walk', PAGES, at => dress.carry ? carrying(walking(at * Math.PI * 2, 1)) : walking(at * Math.PI * 2, 1));
                w.body = new Body(dress, { name: `walk0of${PAGES}`, pose: standing });
                w.body.entity.setLocalScale(w.scale, w.scale, w.scale);
                app.root.addChild(w.body.entity);
            }
            w.body!.entity.enabled = show;
        }
    }

    private away = true;
    update(dt: number, camera: pc.Vec3) {
        const level = Math.max(0, Math.min(CROWDS.length - 1, Math.round(settings.npcs)));
        if (level !== this.shownLevel) this.rebuild(level);
        if (!this.walkers.length) return;
        if (Math.hypot(camera.x - this.middle[0], camera.z - this.middle[1]) > NEAR_VILLAGE) {
            if (!this.away) for (const w of this.walkers) if (w.shown) { w.shown = false; w.body!.entity.enabled = false; }
            this.away = true;
            return;
        }
        if (this.away) this.sortClock = 0;
        this.away = false;
        if (dt <= 0) return;

        // everybody walks; the nearest are drawn
        for (const w of this.walkers) this.move(w, dt);
        this.sortClock -= dt;
        if (this.sortClock <= 0) {
            this.sortClock = SORT_EVERY;
            this.assign(camera);
        }
        for (const w of this.walkers) if (w.shown) this.draw(w, dt, camera);
    }

    // Walk along the street; at its end, carry on along another
    private move(w: Walker, dt: number) {
        // (come out of a street that's closed right there: somewhere else)
        if (!roomAt(this.ways[w.way], w.distance, 0).open) this.putSomewhere(w);
        const way = this.ways[w.way];
        if (w.pause > 0) {
            w.pause -= dt;
        } else if (this.random() < dt / 40) {
            // stop for a while (a shop window, a chat, a photo)
            w.pause = 2 + this.random() * 5;
        }
        const target = w.pause > 0 ? 0 : w.speed;
        w.pace += (target - w.pace) * Math.min(1, dt * 3);
        const on = w.distance + (w.forward ? 1 : -1) * w.pace * dt;
        // (a building across the street: back the other way)
        if (on > 0 && on < way.length && !roomAt(way, on, 0).open && roomAt(way, w.distance, 0).open) w.forward = !w.forward;
        else w.distance = on;
        w.phase += w.pace * dt / (STRIDE * w.scale * Math.max(0.4, stepOf(w))) * Math.PI * 2;

        if (w.distance < 0 || w.distance > way.length) {
            const end = w.distance < 0 ? way.points[0] : way.points[way.points.length - 1];
            const options = (this.ends.get(this.keyOf(end)) ?? []).filter(o => o.way !== w.way);
            if (options.length && this.random() < 0.9) {
                const next = options[Math.floor(this.random() * options.length)];
                w.way = next.way;
                w.forward = next.atStart;
                w.distance = next.atStart ? 0 : this.ways[next.way].length;
                w.side = Math.max(-1, Math.min(1, w.side / Math.max(0.5, way.width / 2))) * Math.max(0, this.ways[next.way].width / 2 - 0.5);
            } else {
                // a dead end: turn round
                w.forward = !w.forward;
                w.distance = Math.max(0, Math.min(way.length, w.distance));
            }
        }

        // where that is on the street
        const now = this.ways[w.way];
        let i = 1;
        while (i < now.along.length - 1 && now.along[i] < w.distance) i++;
        const [ax, az] = now.points[i - 1], [bx, bz] = now.points[i];
        const segment = now.along[i] - now.along[i - 1] || 1;
        const t = Math.max(0, Math.min(1, (w.distance - now.along[i - 1]) / segment));
        const dx = (bx - ax) / segment, dz = (bz - az) / segment;
        const dir = w.forward ? 1 : -1;
        // (each walks on their right, as people do)
        const rightX = -dz * dir, rightZ = dx * dir;
        // (not through the walls beside it)
        const beside = (side: number) => dir * roomAt(now, w.distance, side * dir).side;
        const side = beside(w.side);
        let x = ax + (bx - ax) * t + rightX * side;
        let z = az + (bz - az) * t + rightZ * side;
        // step aside for the player
        const px = player.x - x, pz = player.z - z, d = Math.hypot(px, pz);
        const wantDodge = d < 2.2 ? (px * rightX + pz * rightZ > 0 ? -1 : 1) * (2.2 - d) * 0.8 : 0;
        w.dodge += (wantDodge - w.dodge) * Math.min(1, dt * 4);
        const dodged = beside(side + w.dodge) - side;
        x += rightX * dodged;
        z += rightZ * dodged;
        w.x = x; w.z = z;
        const heading = Math.atan2(dx * dir, dz * dir);
        const change = ((heading - w.heading) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
        w.heading += change * Math.min(1, dt * 6);
    }

    // Put them there, walking (or standing, looking about)
    private draw(w: Walker, dt: number, camera: pc.Vec3) {
        const body = w.body!, y = this.ground.drawnHeight(w.x, w.z) + 0.05, e = body.entity;
        e.setPosition(w.x, y, w.z);
        e.setEulerAngles(0, w.heading * 180 / Math.PI, 0);
        if (!body.detail(Math.hypot(w.x - camera.x, y - camera.y, w.z - camera.z))) {
            const turn = w.phase / (Math.PI * 2);
            body.turnTo(w.pages[Math.floor((turn - Math.floor(turn)) * PAGES) % PAGES]);
            w.look = 0;
            return;
        }
        const pose = body.pose;
        walking(w.phase, stepOf(w), pose);
        if (w.dress.carry) carrying(pose);
        // (standing: towards the shop windows, a friend; walking: mostly ahead)
        const t = performance.now() / 1000 + w.speed * 997;
        const look = (w.pause > 0 ? 45 : 14) * Math.sin(t * 0.43) * Math.sin(t * 0.19 + 1);
        w.look += (look - w.look) * Math.min(1, dt * 3);
        pose.head[1] = w.look; pose.chest[1] += w.look * 0.2; pose.chest[0] += 0.8 * Math.sin(t * 1.5);
        body.show();
    }
}

// (how long their steps are, against a normal walk)
const stepOf = (w: Walker) => Math.min(1, w.pace / 1.05);
