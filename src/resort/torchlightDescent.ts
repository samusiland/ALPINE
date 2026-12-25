import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';
import { MeshBuilder } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { skier } from '../skier';
import { snapCamera } from '../camera';
import { isMenuOpen } from '../menu';
import { showTrick, setFade } from '../hud';
import { career, earn, notify, registerEvent, saveCareer } from '../career';
import { clockMinutes, clockTotal, setClock } from '../dayClock';
import { pointOnLine, type Path, type Person, type ResortSkiers } from './resortSkiers.ts';
import type { Fireworks } from './fireworks.ts';
import type { ResortGround } from './resortGround.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// THE TORCHLIGHT DESCENT
// As Swiss ski schools do on winter evenings (and on Christmas and New
// Year's Eve): at dusk the instructors ski down a piste in one long
// snaking line, each with a burning torch, and the village watches the
// line of fire wind down the mountain. Here: down the Blatten run (50)
// from Furi to the Matterhorn Express valley station at the edge of
// Zermatt, then fireworks over the village.
//
// Meet the ski school at the valley station (15:00 – 19:30) and press
// ENTER: you're taken up to Furi and given a torch, with a place near
// the back of the line. Keep your place: close to the instructor in
// front (not too close), in the line's tracks. At the bottom: how much
// of the way you kept your place, and the fireworks.
// On the real New Year's Eve the village has its own fireworks at
// midnight too.
// --------------------------------------------------

const RUN = /^blatten/i;             // the piste (Blatten 50, Furi – Zermatt)
const START = 17 * 60 + 45;          // when the line sets off
const BOOK_FROM = 15 * 60, BOOK_TO = 19 * 60 + 30;
const NOTICE_AT = 16 * 60 + 30;      // the day's notice (a message in the corner)
const MEET_REACH = 45;               // metres from the meeting point to join
const INSTRUCTORS = 22;
const YOUR_PLACE = 18;               // your place in the line (counted from the front, 0 the leader)
const SPACING = 7;                   // metres between two in the line
const PACE = 6.5;                    // m/s, the line's speed (a slow, even descent)
const WAVE = 70;                     // metres per S of the snaking line
const COUNTDOWN = 4;
const IN_LINE_GAP = 4.5;             // metres ahead or behind your place that still counts
const IN_LINE_SIDE = 3.5;            // metres off the line's tracks that still counts
const LOST = 70;                     // metres behind (or off): you've left the line
const SHOW = 75;                     // seconds of fireworks (New Year's Eve: longer)
const CHURCH = { x: 1870, z: -6221 };      // St. Mauritius on the Kirchplatz (fireworks over it)
const TORCH_LIGHT = 1.5;             // a torch's light on the snow
const YOUR_LIGHT = 0.9;              // ...yours (right beside you: less)
const PUSH_OFF = 4;                  // m/s: your push off at the start
const WAITS = 6;                     // metres behind your place: the leader slows to let you catch up

type State = 'idle' | 'gather' | 'countdown' | 'descent' | 'arrived';

interface Torch {
    root: pc.Entity;
    flame: pc.Entity;
    halo: pc.Entity;
    light: pc.Entity | null;
    phase: number;
}

let torchMesh: { stick: pc.Mesh; quad: pc.Mesh; stickMaterial: pc.StandardMaterial; flame: pc.StandardMaterial; halo: pc.StandardMaterial } | null = null;

export class TorchlightDescent {
    private readonly ground: ResortGround;
    private readonly fireworks: Fireworks;
    private readonly route: Path = { points: [], along: [], halves: [] };
    private readonly length: number = 0;
    private readonly meet: { x: number; z: number } | null = null;
    private readonly hint: HTMLDivElement;
    private readonly keys = { enter: false, close: false };
    private readonly line: Person[] = [];
    private readonly lineD: number[] = [];
    private readonly torches: Torch[] = [];
    private readonly yours: Torch;
    private state: State = 'idle';
    private timer = 0;
    private leader = 0;                  // metres down the route: the leader
    private you = 0;                     // ...and you (your nearest point)
    private inLine = 0;                  // seconds in your place
    private counted = 0;                 // seconds counted
    private lost = 0;                    // seconds too far from the line
    private left = false;                // you left the line
    private finished = false;
    private fireworksStarted = false;
    private down = false;                // the line has reached the bottom
    private shown = '';
    private hand: pc.Entity | null = null;
    private pole: pc.Entity | null = null;
    private noticeDay = -1;
    private lastMinutes = -1;

    constructor(ground: ResortGround, skiers: ResortSkiers, fireworks: Fireworks) {
        this.ground = ground;
        this.fireworks = fireworks;
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint shop-hint climb-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (isMenuOpen() || event.repeat) return;
            const key = event.key.toLowerCase();
            if (key === 'enter') this.keys.enter = true;
            if (key === 'x') this.keys.close = true;
        });
        this.yours = makeTorch(true);

        // the route: the Blatten run's pieces, top to bottom
        const pieces = skiers.pisteLines.filter(l => RUN.test(l.shape.info.name ?? '')).sort((a, b) => b.topHeight - a.topHeight);
        const pts: Point[] = [], halves: number[] = [];
        for (const piece of pieces) {
            const p = piece.path;
            const order = piece.downhill > 0 ? p.points.map((_, i) => i) : p.points.map((_, i) => p.points.length - 1 - i);
            for (const i of order) {
                const [x, z] = p.points[i];
                const last = pts[pts.length - 1];
                if (last && Math.hypot(x - last[0], z - last[1]) < 1) continue;
                // (a gap between pieces bigger than 60 m: not one run)
                if (last && Math.hypot(x - last[0], z - last[1]) > 60) break;
                pts.push([x, z]);
                halves.push(p.halves[i]);
            }
        }
        if (pts.length < 20) { console.warn('ALPINE: no torchlight descent (no Blatten run)'); return; }
        let s = 0;
        pts.forEach((p, i) => {
            if (i > 0) s += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
            this.route.points.push(p);
            this.route.along.push(s);
            this.route.halves.push(halves[i]);
        });
        this.length = s;
        // the meeting point: the valley station at the bottom
        const [ex, ez] = pts[pts.length - 1];
        const station = (ground.resort.stations ?? []).filter(st => /^zermatt/i.test(st.name ?? ''))
            .sort((a, b) => Math.hypot(a.point[0] - ex, a.point[1] - ez) - Math.hypot(b.point[0] - ex, b.point[1] - ez))[0];
        const [mx, mz] = station && Math.hypot(station.point[0] - ex, station.point[1] - ez) < 300 ? station.point : [ex, ez];
        this.meet = { x: mx + (ex - mx) * 0.15, z: mz + (ez - mz) * 0.15 };

        // the instructors, each with a torch (every other one's light on the snow)
        for (let i = 0; i < INSTRUCTORS; i++) {
            this.line.push(skiers.makeInstructor());
            this.lineD.push(0);
            this.torches.push(makeTorch(i % 2 === 0));
        }
        registerEvent({
            id: 'torchlight', title: 'TORCHLIGHT DESCENT', name: 'Blatten (50) · Furi – Zermatt',
            detail: 'Every evening at 17:45 with the ski school, then fireworks · meet at the Matterhorn Express valley station from 15:00',
            status: () => career.torchlight !== undefined ? `BEST ${career.torchlight}% IN LINE` : 'NOT YET',
            go: () => this.goToMeetingPoint()
        });
        console.log(`ALPINE: torchlight descent down the Blatten run, ${Math.round(this.length)} m, ${INSTRUCTORS} instructors`);
    }

    // The GO button: to the meeting point (facing the station)
    goToMeetingPoint() {
        if (!this.meet || this.active) return;
        const m = this.meet;
        const [ex, ez] = this.route.points[this.route.points.length - 1];
        placePlayer(m.x + (ex - m.x) * 0.3, m.z + (ez - m.z) * 0.3, Math.atan2(m.x - ex, m.z - ez) * 180 / Math.PI);
        snapCamera();
        const now = clockMinutes();
        showTrick(now >= BOOK_FROM && now <= BOOK_TO ? 'THE TORCHLIGHT DESCENT · PRESS ENTER TO JOIN' : 'THE TORCHLIGHT DESCENT · TONIGHT AT 17:45 · JOIN HERE FROM 15:00', 4);
    }

    get active(): boolean {
        return this.state === 'gather' || this.state === 'countdown' || this.state === 'descent';
    }

    // For the map: the meeting point
    meetingPoint(): { x: number; z: number } | null {
        return this.meet;
    }

    // ---------- THE ROUTE ----------

    // The line's tracks `d` metres down: the run, swung into big S-bends
    private trackAt(d: number): { x: number; z: number; dirX: number; dirZ: number } {
        const p = pointOnLine(this.route, d);
        const amp = Math.min(p.half * 0.45, 6) * Math.min(1, d / 40, (this.length - d) / 40);
        const off = Math.sin(d / WAVE * Math.PI * 2) * Math.max(0, amp);
        return { x: p.x + p.dirZ * off, z: p.z - p.dirX * off, dirX: p.dirX, dirZ: p.dirZ };
    }

    // your nearest point of the route, searched near where you were
    private locate(x: number, z: number, near: number): number {
        let best = near, bestD = Infinity;
        for (let d = Math.max(0, near - 40); d <= Math.min(this.length, near + 60); d += 1) {
            const p = this.trackAt(d);
            const dd = (p.x - x) ** 2 + (p.z - z) ** 2;
            if (dd < bestD) { bestD = dd; best = d; }
        }
        return best;
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, busy: boolean) {
        const keys = { ...this.keys };
        this.keys.enter = this.keys.close = false;
        this.newYear();
        this.fireworks.update(dt);
        if (!this.meet || this.length <= 0) return;
        this.notice();

        switch (this.state) {
            case 'idle': this.atMeetingPoint(keys.enter, busy); break;
            case 'gather': this.gathering(dt); break;
            case 'countdown': this.countingDown(dt, keys.close); break;
            case 'descent': this.descending(dt, keys.close); break;
            case 'arrived': this.arrived(dt, keys.close); break;
        }
        if (this.state !== 'idle') this.moveLine(dt);
        this.flicker(dt);
    }

    private setHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }

    // The day's notice, in the afternoon (in the village or near it)
    private notice() {
        const day = Math.floor(clockTotal() / 1440);
        if (day === this.noticeDay || clockMinutes() < NOTICE_AT || clockMinutes() > START) return;
        this.noticeDay = day;
        if (Math.hypot(player.x - this.meet!.x, player.z - this.meet!.z) > 4000) return;
        notify('TORCHLIGHT DESCENT TONIGHT', 'At 17:45 the ski school skis down the Blatten run from Furi with torches. Join them: meet at the Matterhorn Express valley station in Zermatt.');
    }

    // At the valley station: join (in the evening)
    private atMeetingPoint(enter: boolean, busy: boolean) {
        const m = this.meet!;
        const near = !busy && !player.riding && !player.airborne && Math.hypot(player.x - m.x, player.z - m.z) < MEET_REACH;
        if (!near) { this.setHint(''); return; }
        const now = clockMinutes();
        const open = now >= BOOK_FROM && now <= BOOK_TO;
        this.setHint(open
            ? 'TORCHLIGHT DESCENT WITH THE SKI SCHOOL · DOWN THE BLATTEN RUN FROM FURI AT 17:45\nTHEN FIREWORKS OVER THE VILLAGE · PRESS ENTER TO JOIN'
            : 'TORCHLIGHT DESCENT WITH THE SKI SCHOOL · EVERY EVENING AT 17:45\nMEET HERE FROM 15:00');
        if (!open || !enter) return;
        this.setHint('');
        this.state = 'gather';
        this.timer = 0;
    }

    // Up to Furi with the ski school (a fade), torches lit
    private gathering(dt: number) {
        this.timer += dt;
        const t = this.timer;
        if (t < 1) { setFade(t); return; }
        if (t - dt < 1) {
            setFade(1);
            if (clockMinutes() < START) setClock(START);
            this.leader = YOUR_PLACE * SPACING + 12;
            this.you = this.leader - YOUR_PLACE * SPACING;
            this.inLine = this.counted = this.lost = 0;
            this.left = this.finished = this.fireworksStarted = this.down = false;
            for (let i = 0; i < INSTRUCTORS; i++) {
                const d = this.slotD(i);
                this.lineD[i] = d;
                const p = this.trackAt(d);
                const person = this.line[i];
                person.snap(p.x, p.z, Math.atan2(p.dirX, p.dirZ) * 180 / Math.PI);
                person.root.enabled = true;
                this.torches[i].root.enabled = true;
            }
            const p = this.trackAt(this.you);
            placePlayer(p.x, p.z, Math.atan2(p.dirX, p.dirZ) * 180 / Math.PI);
            this.takeTorch();
            snapCamera();
            showTrick('FURI · 1,867 M · TORCHES LIT', 3);
        }
        if (t > 1.6) {
            setFade(Math.max(0, 1 - (t - 1.6) / 1.2));
            if (t > 2.8) { setFade(0); this.state = 'countdown'; this.timer = 0; }
        }
    }

    private countingDown(dt: number, close: boolean) {
        this.timer += dt;
        this.holdYourPlace();
        const left = COUNTDOWN - this.timer;
        this.setHint(`TORCHLIGHT DESCENT · YOUR PLACE: ${YOUR_PLACE + 1} OF ${INSTRUCTORS + 1}\nTHE LINE SETS OFF IN ${Math.max(1, Math.ceil(left))} · KEEP YOUR PLACE BEHIND THE INSTRUCTOR IN FRONT`);
        if (close) { this.end(); return; }
        if (left <= 0) { this.state = 'descent'; this.timer = 0; player.speed = PUSH_OFF; }
    }

    // (standing in your place before the start)
    private holdYourPlace() {
        const p = this.trackAt(this.you);
        player.x = p.x; player.z = p.z;
        player.y = this.ground.surfaceHeight(p.x, p.z);
        player.heading = Math.atan2(p.dirX, p.dirZ) * 180 / Math.PI;
        player.speed = 0;
    }

    // where one of the line should be (from the leader); at the bottom
    // they all come down and gather close together
    private slotD(i: number): number {
        const gathered = this.length - 3 - i * 2.2;
        return this.down ? gathered : Math.min(gathered, this.leader - i * SPACING);
    }

    private descending(dt: number, close: boolean) {
        this.timer += dt;
        if (close) { this.end(); return; }
        // you: where you are along the line, how far off your place
        this.you = this.locate(player.x, player.z, this.you);
        const track = this.trackAt(this.you);
        const side = Math.hypot(player.x - track.x, player.z - track.z);
        const gap = this.slotD(YOUR_PLACE) - this.you;          // (+: behind your place)

        // the leader: speeding up gently from the start, slowing at the
        // bottom, and for you if you fall behind (the line waits for its
        // last skiers, as a real one does)
        const wait = this.left ? 1 : Math.max(0.25, Math.min(1, 1 - (gap - WAITS) / 14));
        const speed = PACE * Math.min(1, 0.3 + this.timer / 6) * Math.max(0.35, Math.min(1, (this.length - this.leader) / 60)) * wait;
        this.leader = Math.min(this.length - 2, this.leader + speed * dt);
        if (this.leader >= this.length - 3) this.down = true;

        if (!this.left && !this.finished && !this.down) {
            const down = player.crashTimer > 0;
            const ok = !down && Math.abs(gap) < IN_LINE_GAP && side < IN_LINE_SIDE;
            this.counted += dt;
            if (ok) this.inLine += dt;
            const far = gap > LOST || side > 30;
            this.lost = far ? this.lost + dt : 0;
            if (this.lost > 4) {
                this.left = true;
                showTrick('YOU LEFT THE LINE', 3);
            }
            const share = this.counted > 0 ? this.inLine / this.counted : 1;
            const advice = down ? 'GET UP AND CATCH UP WITH THE LINE'
                : side > IN_LINE_SIDE ? 'BACK INTO THE LINE: FOLLOW THE TRACKS OF THE TORCH IN FRONT'
                : gap > IN_LINE_GAP ? 'FALLING BEHIND: CLOSE UP (W)'
                : gap < -IN_LINE_GAP * 0.6 ? 'TOO CLOSE: SLOW DOWN (S)'
                : 'IN YOUR PLACE';
            this.setHint(`TORCHLIGHT DESCENT · ${advice}\nIN LINE ${Math.round(share * 100)}% OF THE WAY · ${Math.max(0, Math.round(this.length - this.you))} M TO THE VILLAGE · X LEAVE`);
        }
        if (this.down && !this.left && !this.finished) {
            const to = Math.max(0, Math.round(this.slotD(YOUR_PLACE) - this.you));
            this.setHint(`TORCHLIGHT DESCENT · THE LINE HAS GATHERED IN THE VILLAGE\nSKI DOWN TO JOIN THEM (W TO PUSH) · ${to} M`);
        }
        // the line at the bottom: fireworks
        if (!this.fireworksStarted && this.down) {
            this.fireworksStarted = true;
            const now = new Date();
            const newYearsEve = now.getMonth() === 11 && now.getDate() === 31;
            this.fireworks.show(CHURCH.x, this.ground.surfaceHeight(CHURCH.x, CHURCH.z), CHURCH.z, newYearsEve ? SHOW * 2 : SHOW);
        }
        // you at the bottom (or the line's there and you've left it)
        if (!this.finished && this.down && (this.you >= this.slotD(YOUR_PLACE) - 10 || this.left)) this.finish();
    }

    private finish() {
        this.finished = true;
        this.state = 'arrived';
        this.timer = 0;
        const share = this.counted > 0 ? this.inLine / this.counted : 0;
        if (this.left) {
            showTrick('THE TORCHLIGHT DESCENT · YOU LEFT THE LINE', 4);
        } else {
            const pct = Math.round(share * 100);
            const words = pct >= 90 ? 'A PERFECT PLACE IN THE LINE' : pct >= 70 ? 'A GOOD PLACE IN THE LINE' : pct >= 40 ? 'A WOBBLY LINE' : 'ALL OVER THE PLACE';
            showTrick(`TORCHLIGHT DESCENT · ${words} · IN LINE ${pct}%`, 5);
            earn(Math.round(250 * share), Math.round(200 * share) + 40, 'TORCHLIGHT DESCENT');
            career.torchlight = Math.max(career.torchlight ?? 0, pct);
            saveCareer();
        }
    }

    private arrived(dt: number, close: boolean) {
        this.timer += dt;
        const near = Math.hypot(player.x - CHURCH.x, player.z - CHURCH.z) < 2500;
        this.setHint(this.fireworks.showing && near ? 'FIREWORKS OVER THE VILLAGE · LOOK TOWARDS THE CHURCH · X TO GO' : '');
        if (close || (!this.fireworks.showing && this.timer > 5) || !near) this.end();
    }

    private end() {
        this.state = 'idle';
        this.setHint('');
        setFade(0);
        for (let i = 0; i < INSTRUCTORS; i++) {
            this.line[i].root.enabled = false;
            this.torches[i].root.enabled = false;
            if (this.torches[i].light) this.torches[i].light!.enabled = false;
        }
        this.giveBackTorch();
    }

    // ---------- THE LINE ----------

    private moveLine(dt: number) {
        // in front of you: each in their place from the leader; behind
        // you: behind you (they don't overtake: they wait if you stop)
        const behindYou = this.left || this.state === 'arrived' ? Infinity : this.you;
        for (let i = 0; i < INSTRUCTORS; i++) {
            const place = i < YOUR_PLACE ? i : i + 1;        // (your place is taken by you)
            let d = this.slotD(place);
            if (place > YOUR_PLACE) d = Math.min(d, behindYou - (place - YOUR_PLACE) * SPACING);
            // at the bottom: they gather close together
            d = Math.min(d, this.length - 3 - place * 2.2);
            if (this.state === 'descent' || this.state === 'arrived') d = Math.max(this.lineD[i], d);
            this.lineD[i] = d;
            const p = this.trackAt(Math.max(0, d));
            const person = this.line[i];
            if (this.state === 'gather' || this.state === 'countdown') person.snap(p.x, p.z, Math.atan2(p.dirX, p.dirZ) * 180 / Math.PI);
            else person.moveTo(p.x, p.z, dt, PACE * 1.4);
            person.place(this.ground, dt);
            this.placeTorch(this.torches[i], person.root.getPosition(), person.heading);
        }
        if (this.hand) {
            const h = this.hand.getPosition();
            this.placeTorch(this.yours, h, player.heading, true);
        }
    }

    // A torch in an instructor's right hand (held up), or in yours
    private placeTorch(t: Torch, at: pc.Vec3, heading: number, inHand = false) {
        const h = heading * Math.PI / 180;
        const rx = -Math.cos(h), rz = Math.sin(h);           // (to the right)
        const fx = Math.sin(h), fz = Math.cos(h);
        if (inHand) t.root.setPosition(at.x + fx * 0.05, at.y - 0.05, at.z + fz * 0.05);
        else t.root.setPosition(at.x + rx * 0.34 + fx * 0.22, at.y + 0.92, at.z + rz * 0.34 + fz * 0.22);
        t.root.setEulerAngles(8, heading, 0);
    }

    // the flames flicker; the glow stays visible from afar
    private flicker(dt: number) {
        const cam = cameraEntity.getPosition();
        const all = this.state === 'idle' ? [] : [...this.torches, ...(this.hand ? [this.yours] : [])];
        for (const t of all) {
            if (!t.root.enabled) continue;
            t.phase += dt;
            const f = 0.82 + 0.1 * Math.sin(t.phase * 11.3) + 0.08 * Math.sin(t.phase * 23.7 + 1.3) + 0.05 * Math.sin(t.phase * 41.1);
            const p = t.flame.getPosition();
            const yaw = Math.atan2(cam.x - p.x, cam.z - p.z) * 180 / Math.PI;
            t.flame.setEulerAngles(0, yaw, 0);
            t.flame.setLocalScale(0.2 * (0.9 + 0.2 * f), 0.42 * f, 1);
            const d = cam.distance(p);
            const s = (0.9 + d * 0.007) * (0.9 + 0.15 * f);
            t.halo.lookAt(cam);
            t.halo.setLocalScale(s, s, 1);
            if (t.light) {
                t.light.light!.intensity = (t === this.yours ? YOUR_LIGHT : TORCH_LIGHT) * f;
                t.light.enabled = true;
            }
        }
    }

    // your right hand's pole swapped for a torch (and back)
    private takeTorch() {
        const hands = skier.find((e: pc.GraphNode) => e.name === 'Hand') as pc.Entity[];
        const h = player.heading * Math.PI / 180;
        const rx = -Math.cos(h), rz = Math.sin(h);
        hands.sort((a, b) => {
            const pa = a.getPosition(), pb = b.getPosition();
            return (pb.x * rx + pb.z * rz) - (pa.x * rx + pa.z * rz);
        });
        this.hand = hands[0] ?? null;
        this.pole = (this.hand?.findByName('Pole') as pc.Entity | null) ?? null;
        if (this.pole) this.pole.enabled = false;
        this.yours.root.enabled = true;
    }

    private giveBackTorch() {
        if (this.pole) this.pole.enabled = true;
        this.pole = null;
        this.hand = null;
        this.yours.root.enabled = false;
        if (this.yours.light) this.yours.light.enabled = false;
    }

    // ---------- NEW YEAR ----------

    // On the real New Year's Eve: at midnight (the game's clock), the
    // village's fireworks
    private newYear() {
        const now = clockMinutes();
        const last = this.lastMinutes;
        this.lastMinutes = now;
        if (last < 0 || !(last > 1380 && now < 60)) return;
        const date = new Date();
        const eve = (date.getMonth() === 11 && date.getDate() === 31) || (date.getMonth() === 0 && date.getDate() === 1);
        if (!eve) return;
        if (Math.hypot(player.x - CHURCH.x, player.z - CHURCH.z) > 6000) return;
        this.fireworks.show(CHURCH.x, this.ground.surfaceHeight(CHURCH.x, CHURCH.z), CHURCH.z, SHOW * 3);
        showTrick('E GUETS NÖIS! · HAPPY NEW YEAR', 6);
    }
}

// ---------- THE TORCHES ----------

// A wooden torch with a flame on top (a camera-facing teardrop of fire,
// turned only about the upright, so it stands up), a soft glow round it
// and, for some, an orange light on the snow
function makeTorch(lit: boolean): Torch {
    if (!torchMesh) {
        const stick = new MeshBuilder();
        stick.addCylinder(0, 0, 0, 0.018, 0.62, 8, [70, 45, 28], [30, 22, 18]);
        stick.addCylinder(0, 0.6, 0, 0.032, 0.08, 8, [40, 30, 22], [20, 16, 14]);
        const quad = new MeshBuilder();
        quad.addSurface(1, 1, (r, c) => [c - 0.5, r ? 0 : 1, 0], { uv: (r, c) => [c, r], color: () => [255, 255, 255], facing: [0, 0, 1] });
        const stickMaterial = new pc.StandardMaterial();
        stickMaterial.diffuseVertexColor = true;
        stickMaterial.gloss = 0.2;
        stickMaterial.update();
        const glowing = (texture: pc.Texture) => {
            const m = new pc.StandardMaterial();
            m.useLighting = false;
            m.useSkybox = false;
            m.diffuse = new pc.Color(0, 0, 0);
            m.emissive = new pc.Color(1, 1, 1);
            m.emissiveMap = texture;
            m.blendType = pc.BLEND_ADDITIVE;
            m.depthWrite = false;
            m.cull = pc.CULLFACE_NONE;
            m.update();
            return m;
        };
        torchMesh = {
            stick: stick.toMesh(app.graphicsDevice), quad: quad.toMesh(app.graphicsDevice), stickMaterial,
            flame: glowing(flameTexture()), halo: glowing(haloTexture())
        };
    }
    const tm = torchMesh;
    const root = new pc.Entity('Torch');
    const stick = new pc.Entity('Torch stick');
    stick.addComponent('render', { meshInstances: [new pc.MeshInstance(tm.stick, tm.stickMaterial)], castShadows: false });
    root.addChild(stick);
    const flame = new pc.Entity('Torch flame');
    flame.addComponent('render', { meshInstances: [new pc.MeshInstance(tm.quad, tm.flame)], castShadows: false, receiveShadows: false });
    flame.setLocalPosition(0, 0.64, 0);
    root.addChild(flame);
    const halo = new pc.Entity('Torch glow');
    // (the quad's middle at the flame)
    const haloQuad = new pc.Entity();
    haloQuad.addComponent('render', { meshInstances: [new pc.MeshInstance(tm.quad, tm.halo)], castShadows: false, receiveShadows: false });
    haloQuad.setLocalPosition(0, -0.5, 0);
    halo.addChild(haloQuad);
    halo.setLocalPosition(0, 0.8, 0);
    root.addChild(halo);
    let light: pc.Entity | null = null;
    if (lit) {
        light = new pc.Entity('Torch light');
        light.addComponent('light', {
            type: 'omni', color: new pc.Color(1, 0.62, 0.32), intensity: TORCH_LIGHT, range: 11,
            falloffMode: pc.LIGHTFALLOFF_INVERSESQUARED, castShadows: false
        });
        light.setLocalPosition(0, 0.85, 0);
        root.addChild(light);
    }
    root.enabled = false;
    app.root.addChild(root);
    return { root, flame, halo, light, phase: Math.random() * 10 };
}

// a flame: white-yellow at the bottom of the core, orange, red at the tips
function flameTexture(): pc.Texture {
    const w = 64, h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    // (a teardrop: round at the bottom, a point at the top)
    const glow = ctx.createRadialGradient(w / 2, h * 0.72, 2, w / 2, h * 0.62, h * 0.5);
    glow.addColorStop(0, 'rgba(255,250,215,1)');
    glow.addColorStop(0.25, 'rgba(255,205,90,1)');
    glow.addColorStop(0.55, 'rgba(240,110,25,0.85)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.moveTo(w / 2, 2);
    ctx.bezierCurveTo(w * 0.78, h * 0.35, w * 0.98, h * 0.7, w / 2, h - 4);
    ctx.bezierCurveTo(w * 0.02, h * 0.7, w * 0.22, h * 0.35, w / 2, 2);
    ctx.fill();
    const texture = new pc.Texture(app.graphicsDevice, { width: w, height: h, mipmaps: true, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE });
    texture.setSource(canvas);
    return texture;
}

// the glow round a flame: soft orange, fading out
function haloTexture(): pc.Texture {
    const s = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = s;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,200,110,1)');
    g.addColorStop(0.12, 'rgba(255,160,60,0.8)');
    g.addColorStop(0.35, 'rgba(230,110,30,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    const texture = new pc.Texture(app.graphicsDevice, { width: s, height: s, mipmaps: true, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE });
    texture.setSource(canvas);
    return texture;
}
