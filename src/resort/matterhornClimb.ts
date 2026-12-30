import { isOpen, lockedText } from '../unlocks';
import * as pc from 'playcanvas';
import { player, placePlayer, setWalkLeader } from '../player';
import type { PlayerInput } from '../input';
import { isMenuOpen } from '../menu';
import { showTrick, setFade } from '../hud';
import { career, earn, spend, formatChf } from '../career';
import { clockMinutes, setClock } from '../dayClock';
import { weatherAt } from '../weatherCycle';
import { openWing } from '../gliderFlight';
import { spreadWingsuit } from '../wingsuitFlight';
import { snapCamera } from '../camera';
import { nightLightsOn } from './nightLights.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import { createGuide, poseGuide, createRope, hangRope, showRope, addSolvayHut, addFixedRopes, addSummitCross, createFallingRocks, createHeadlamp, aimHeadlamp, hideHeadlamp, type Guide, type Rope, type Headlamp } from './matterhornModels.ts';
import { soundSystem, soundOutput } from '../audio';
import type { Vec3Tuple } from '../meshBuilder';

// --------------------------------------------------
// CLIMBING THE MATTERHORN (with a mountain guide, by the Hörnli ridge)
// As people really do it:
//   - meet your guide at Schwarzsee (ENTER there to book him); the path
//     goes up to the Hörnli hut (3,260 m), where you have dinner and
//     sleep
//   - 3:30 in the morning: headlamps on, roped together, up the Hörnli
//     ridge: the Moseley slabs, the Solvay hut (the little emergency
//     shelter at 4,003 m), the Shoulder, the fixed ropes, the Roof (the
//     last snow slope) and the summit, 4,478 m, as the sun comes up
//   - your guide leads, you follow on the rope: hold W to climb after
//     him (SHIFT a little faster, ENTER skips to the next landmark; the
//     time passes as it really would). Fall behind and the rope goes
//     tight: he waits and calls you up. On the steep steps he climbs a
//     rope length first, turns round to hold the rope, and calls you up
//     to him; at each landmark he waits for you
//   - on top: look around, then 1 paraglide down to Zermatt, 2 jump off
//     the north face in the wingsuit, or 3 climb down with your guide
// --------------------------------------------------

const HUT_ALTITUDE = 3260, SUMMIT_ALTITUDE = 4478;      // the real heights (for the landmarks)
const PRICE = 1450;                 // CHF: a guide for the Hörnli ridge
const REACH = 45;                   // metres from the meeting point to book
const PACE = 1.9;                   // m/s along the route holding W
const FAST = 3.0;                   // with SHIFT
const REAL_PACE = 0.13;             // m/s a real party makes along the ridge (for the time skipped)
const STEP = 4;                     // metres between the route's points
const AHEAD = 6;                    // metres the guide starts ahead of you
const ROPE = 10;                    // metres of rope between you
const CLOSE = 2.4;                  // the nearest you come up behind him
const GUIDE_PACE = 1.75;            // m/s he climbs on easy ground
const GUIDE_STEEP = 1.3;            // m/s up a steep step (leading it)
const STEEP = 0.5;                  // how steep (0..1, see the scramble) a step he leads first
const HARD_PARTS = ['MOSELEY', 'SHOULDER'];             // where he does: the slabs, the fixed ropes
const HARD_LENGTH = 60;             // metres on from those landmarks (the Shoulder: up to the Roof)
const MARK_REST = 2.5;              // seconds he stops with you at a landmark
const LOST = 30;                    // metres off the route: you were moved away (map, heli, R)
const EVENING = 18 * 60, START = 3 * 60 + 30;           // dinner at the hut; off at 3:30

// Breath: the air gets thin up there. Climbing uses it (more when
// pushing on with SHIFT, more the higher you are), a rest gets it back
const BREATH_USE = 0.008;           // per second at the normal pace, at the hut
const BREATH_USE_FAST = 0.05;       // per second with SHIFT
const BREATH_BACK = 0.14;           // per second standing still
const TIRED = 0.12;                 // below this: only a slow plod

// Rockfall: now and then a stone comes down the ridge. Stop (let go of
// W) and press yourself against the rock until it has passed
const ROCKFALL_EVERY: [number, number] = [35, 75];   // seconds of climbing between
const ROCKFALL_WARNING = 1.6;       // seconds from the shout to the stones passing
const ROCKFALL_PASS = 2.2;          // seconds the stones take to fly past

// what your guide says at each landmark
const GUIDE_TALK: Record<string, string> = {
    'THE FIRST FIXED ROPES ABOVE THE HUT': 'YOUR GUIDE: "STAY CLOSE. IN THE DARK THE ROUTE IS EASY TO LOSE."',
    'THE LOWER MOSELEY SLAB': 'YOUR GUIDE: "MOSELEY SLAB. A CLIMBER FELL HERE IN 1879. HANDS ON THE ROCK."',
    'THE SOLVAY HUT · 4,003 M': 'YOUR GUIDE: "THE SOLVAY HUT, ONLY FOR EMERGENCIES. A DRINK, THEN ON."',
    'THE UPPER MOSELEY SLAB': 'YOUR GUIDE: "OVER 4,000 M NOW. BREATHE SLOWLY, SMALL STEPS."',
    'THE SHOULDER · THE FIXED ROPES START': 'YOUR GUIDE: "CRAMPONS ON. FROM HERE WE PULL UP ON THE FIXED ROPES."',
    'THE ROOF · THE LAST SNOW SLOPE': 'YOUR GUIDE: "THE ROOF. ONE STEP AT A TIME. THE TOP IS RIGHT THERE."'
};

// the landmarks: real height, name
const LANDMARKS: [number, string][] = [
    [3400, 'THE FIRST FIXED ROPES ABOVE THE HUT'],
    [3800, 'THE LOWER MOSELEY SLAB'],
    [4003, 'THE SOLVAY HUT · 4,003 M'],
    [4120, 'THE UPPER MOSELEY SLAB'],
    [4250, 'THE SHOULDER · THE FIXED ROPES START'],
    [4400, 'THE ROOF · THE LAST SNOW SLOPE'],
    [SUMMIT_ALTITUDE, 'THE SUMMIT']
];

type Phase = 'idle' | 'toHut' | 'climb' | 'summit' | 'down';
// what your guide is doing: climbing (you follow), leading a steep step
// (you wait for him), holding the rope for you to climb up to him,
// waiting for a tight rope to go slack, stopped with you at a landmark
type GuideDoing = 'climb' | 'lead' | 'belay' | 'wait' | 'mark';
interface RoutePoint { x: number; y: number; z: number; s: number }

export class MatterhornClimb {
    private readonly ground: ResortGround;
    private readonly route: RoutePoint[] = [];
    private readonly length: number = 0;
    private readonly marks: { s: number; name: string }[] = [];
    private readonly meet: { x: number; z: number; heading: number } | null = null;
    private readonly toZermatt: number = 0;          // heading from the summit down to Zermatt
    private readonly northFace: number = 180;        // heading off the north face
    private readonly startS: number = 0;             // where the climb starts (outside the hut)
    private readonly guide: Guide;
    private readonly rope: Rope;
    private readonly lamp: Headlamp;
    private readonly guideLamp: Headlamp;
    private doing: GuideDoing = 'climb';
    private holdS = 0;              // where you wait while he leads a step
    private guideMark = 0;          // the next landmark he stops at
    private restTime = 0;
    private callTime = 0;           // (not calling out every second)
    private readonly hint: HTMLDivElement;
    private readonly card: HTMLDivElement;
    private phase: Phase = 'idle';
    private s = 0;                  // metres along the route
    private pace = 0;
    private guideS = 0;
    private nextMark = 0;
    private timer = 0;
    private skip = -1;              // fading to this route distance (-1 = no skip)
    private keys = { enter: false, back: false, one: false, two: false, three: false };
    private shown = '';
    private message = '';
    private messageTime = 0;
    private breath = 1;             // 0..1 (see BREATH_USE)
    private tiredWarned = false;
    private talk = '';              // what the guide just said
    private talkTime = 0;
    private rockIn = 0;             // seconds until the next rockfall
    private rockT = -1;             // seconds into a rockfall (-1 = none)
    private rockHit = false;
    private readonly rocks: pc.Entity[];
    private readonly rockFlight: { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number }[] = [];

    constructor(ground: ResortGround, macro: MacroMaps, hut: { x: number; z: number } | null) {
        this.ground = ground;
        this.guide = createGuide(macro);
        this.guide.root.enabled = false;
        this.rope = createRope(macro);
        showRope(this.rope, false);
        this.rocks = createFallingRocks(macro);

        // the headlamps (on at night): yours and his (his glows from his
        // helmet already)
        this.lamp = createHeadlamp('Headlamp');
        this.guideLamp = createHeadlamp('Guide headlamp', 0.85);
        this.guideLamp.glow.enabled = false;

        this.hint = document.createElement('div');
        this.hint.className = 'race-hint shop-hint climb-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        this.card = document.createElement('div');
        this.card.className = 'climb-card';
        document.querySelector('#hud')!.appendChild(this.card);

        window.addEventListener('keydown', event => {
            if (event.repeat || isMenuOpen()) return;
            const k = event.key.toLowerCase();
            if (k === 'enter') this.keys.enter = true;
            else if (k === 'x') this.keys.back = true;
            else if (k === '1') this.keys.one = true;
            else if (k === '2') this.keys.two = true;
            else if (k === '3') this.keys.three = true;
        });

        const peak = ground.resort.peaks?.find(p => p.name === 'Matterhorn');
        if (!peak || !hut) { console.warn('ALPINE: no Matterhorn climb (no peak or hut)'); return; }
        // (by the Schwarzsee lift station: the path to the hut starts there)
        const station = ground.resort.stations?.find(st => /^schwarzsee/i.test(st.name ?? ''));
        if (!station) { console.warn('ALPINE: no Matterhorn climb (no Schwarzsee station)'); return; }
        const [mx, mz] = station.point;
        this.meet = { x: mx + 14, z: mz + 6, heading: Math.atan2(hut.x - mx, hut.z - mz) * 180 / Math.PI };
        this.length = this.trace(peak.point[0], peak.point[1], hut.x, hut.z);
        if (this.length <= 0) return;
        const top = this.route[this.route.length - 1];
        // (outside the hut, not in it)
        this.startS = this.route.find(p => Math.hypot(p.x - hut.x, p.z - hut.z) > 30)?.s ?? 0;
        this.toZermatt = this.steepest(top, 60, 130);    // (off the east face, towards Zermatt)
        this.northFace = this.steepest(top, 150, 210);

        // the landmarks along the route, at their real heights (mapped
        // onto the ground's heights between the hut and the summit)
        const bottom = this.route[0].y;
        const ground01 = (real: number) => bottom + (real - HUT_ALTITUDE) / (SUMMIT_ALTITUDE - HUT_ALTITUDE) * (top.y - bottom);
        for (const [real, name] of LANDMARKS) {
            const want = ground01(real);
            const at = real >= SUMMIT_ALTITUDE ? this.route.length - 1 : this.route.findIndex(p => p.y >= want);
            if (at > 0) this.marks.push({ s: this.route[at].s, name });
        }
        this.buildMountain(macro, ground01);
        console.log(`ALPINE: the Hörnli ridge, ${Math.round(this.length)} m from the hut (${Math.round(bottom)} m) to the summit (${Math.round(top.y)} m)`);
    }

    // The route up the Hörnli ridge: from the summit, follow the crest
    // down (always the highest ground a step further, keeping on towards
    // the hut), then turn it round and smooth it
    private trace(px: number, pz: number, hx: number, hz: number): number {
        const height = (x: number, z: number) => this.ground.surfaceHeight(x, z);
        // the very top near the mapped peak
        let tx = px, tz = pz, ty = -Infinity;
        for (let dx = -150; dx <= 150; dx += 4) for (let dz = -150; dz <= 150; dz += 4) {
            const h = height(px + dx, pz + dz);
            if (h > ty) { ty = h; tx = px + dx; tz = pz + dz; }
        }
        const down: [number, number][] = [[tx, tz]];
        let x = tx, z = tz, y = ty;
        const hutY = height(hx, hz);
        for (let i = 0; i < 1200 && Math.hypot(hx - x, hz - z) > 25; i++) {
            const aim = Math.atan2(hx - x, hz - z);
            let best: [number, number, number] | null = null, bestScore = -Infinity;
            for (let a = -60; a <= 60; a += 6) {
                const ang = aim + a * Math.PI / 180;
                const nx = x + Math.sin(ang) * STEP, nz = z + Math.cos(ang) * STEP;
                const nh = height(nx, nz);
                if (nh > y - 0.2) continue;                 // always down
                const score = nh + 1.2 * Math.cos(a * Math.PI / 180) * STEP;
                if (score > bestScore) { bestScore = score; best = [nx, nz, nh]; }
            }
            if (!best || best[2] < hutY - 5) {
                // (nothing lower ahead, or below the hut: walk straight to it)
                const d = Math.hypot(hx - x, hz - z);
                x += (hx - x) / d * STEP; z += (hz - z) / d * STEP; y = height(x, z);
            } else [x, z, y] = best;
            down.push([x, z]);
        }
        down.push([hx, hz]);
        down.reverse();
        // smooth (a few passes, the ends fixed)
        let pts = down;
        for (let pass = 0; pass < 3; pass++) {
            pts = pts.map((p, i) => i === 0 || i === pts.length - 1 ? p
                : [(pts[i - 1][0] + p[0] * 2 + pts[i + 1][0]) / 4, (pts[i - 1][1] + p[1] * 2 + pts[i + 1][1]) / 4] as [number, number]);
        }
        let s = 0;
        for (let i = 0; i < pts.length; i++) {
            const [px2, pz2] = pts[i];
            if (i > 0) s += Math.hypot(px2 - pts[i - 1][0], pz2 - pts[i - 1][1], height(px2, pz2) - this.route[i - 1].y);
            this.route.push({ x: px2, z: pz2, y: height(px2, pz2), s });
        }
        return s;
    }

    // The Solvay hut, the fixed ropes and the cross on the summit
    private buildMountain(macro: MacroMaps, ground01: (real: number) => number) {
        const solvay = this.route.findIndex(p => p.y >= ground01(4003));
        if (solvay > 0) {
            // on the flattest ledge beside the route near there (the real
            // one sits on a small shelf of the ridge), set into the slope:
            // the floor at the uphill side's ground, a stone footing down
            // to the lowest
            let best: { x: number; z: number; heading: number; high: number; low: number } | null = null;
            for (let i = Math.max(1, solvay - 12); i <= Math.min(this.route.length - 2, solvay + 12); i++) {
                const p = this.route[i], q = this.route[i + 1];
                const heading = Math.atan2(q.x - p.x, q.z - p.z) * 180 / Math.PI;
                for (const off of [-4.5, -3, 3, 4.5]) {
                    const h = (heading + 90) * Math.PI / 180;
                    const hx = p.x + Math.sin(h) * off, hz = p.z + Math.cos(h) * off;
                    let high = -Infinity, low = Infinity;
                    for (const [cx, cz] of [[-2.2, -1.8], [2.2, -1.8], [-2.2, 1.8], [2.2, 1.8], [0, 0]]) {
                        const g = this.ground.surfaceHeight(hx + cx, hz + cz);
                        high = Math.max(high, g); low = Math.min(low, g);
                    }
                    if (!best || high - low < best.high - best.low) best = { x: hx, z: hz, heading: heading + (off > 0 ? 90 : -90), high, low };
                }
            }
            if (best) {
                const floor = best.high - 0.6;
                addSolvayHut(macro, best.x, floor, best.z, best.heading, floor - best.low + 0.3);
            }
        }
        // fixed ropes: from the Shoulder to the Roof, a stanchion every 12 m
        const from = this.route.findIndex(p => p.y >= ground01(4250));
        const to = this.route.findIndex(p => p.y >= ground01(4420));
        if (from > 0 && to > from) {
            const line: Vec3Tuple[] = [];
            let last = -Infinity;
            for (let i = from; i <= to; i++) {
                const p = this.route[i];
                if (p.s - last < 12 && i !== to) continue;
                last = p.s;
                const q = this.route[Math.min(this.route.length - 1, i + 1)], o = this.route[Math.max(0, i - 1)];
                const heading = Math.atan2(q.x - o.x, q.z - o.z);
                const x = p.x + Math.cos(heading) * 0.9, z = p.z - Math.sin(heading) * 0.9;     // (to the right of the route)
                line.push([x, this.ground.surfaceHeight(x, z), z]);
            }
            addFixedRopes(macro, line);
        }
        // the cross: on the Italian summit, just west along the summit
        // ridge from the Swiss one (here: the highest ground 12 to 40 m
        // west of the top)
        const top = this.route[this.route.length - 1];
        let cx = top.x - 12, cz = top.z, cy = -Infinity;
        for (let d = 12; d <= 40; d += 2) for (let a = 230; a <= 310; a += 5) {
            const h = a * Math.PI / 180, x = top.x + Math.sin(h) * d, z = top.z + Math.cos(h) * d;
            const y = this.ground.surfaceHeight(x, z) + d * 0.08;      // (a little further is better, if almost as high)
            if (y > cy) { cy = y; cx = x; cz = z; }
        }
        cy = this.ground.surfaceHeight(cx, cz);
        addSummitCross(macro, cx, cy - 0.3, cz, 90);
    }

    // Of the headings from `from` to `to` (degrees), the one where the
    // ground drops away fastest from the top (to launch off)
    private steepest(top: RoutePoint, from: number, to: number): number {
        let best = (from + to) / 2, lowest = Infinity;
        for (let a = from; a <= to; a += 5) {
            const h = a * Math.PI / 180;
            let sum = 0;
            for (const d of [30, 60, 120]) sum += this.ground.surfaceHeight(top.x + Math.sin(h) * d, top.z + Math.cos(h) * d);
            if (sum < lowest) { lowest = sum; best = a; }
        }
        return best;
    }

    // A point along the route (s metres from the hut)
    private at(s: number): RoutePoint {
        const r = this.route;
        s = Math.max(0, Math.min(this.length, s));
        let lo = 0, hi = r.length - 1;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (r[mid].s <= s) lo = mid; else hi = mid; }
        const a = r[lo], b = r[hi], t = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
        return { x, z, y: this.ground.surfaceHeight(x, z), s };
    }

    private headingAt(s: number): number {
        const a = this.at(s - 2), b = this.at(s + 2);
        return Math.atan2(b.x - a.x, b.z - a.z) * 180 / Math.PI;
    }

    // The climb moves you (player.ts calls this instead of walking)
    private lead = (dt: number, input: PlayerInput) => {
        let want = 0;
        if (this.phase === 'climb' && this.skip < 0 && input.accelerate) want = input.grab && this.breath > TIRED ? FAST : PACE;
        // steep rock: hand over hand, slower; out of breath: a slow plod
        const grade = (this.at(this.s + 3).y - this.at(this.s - 3).y) / 6;
        const scramble = this.phase === 'climb' ? Math.max(0, Math.min(1, (grade - 0.22) / 0.45)) : 0;
        player.scramble += (scramble - player.scramble) * Math.min(1, dt * 3);
        want *= 1 - 0.4 * player.scramble;
        if (this.breath < TIRED) want = Math.min(want, PACE * 0.35);
        // on the rope behind him: never past him (and staying put while
        // he leads a step); slowing as you come up to him
        const most = this.mostS();
        want = Math.min(want, Math.max(0, most - this.s) * 1.6);
        this.pace += (want - this.pace) * Math.min(1, dt * 4);
        player.pressedToRock = this.rockT >= 0 && this.pace < 0.25;
        const before = this.s;
        this.s = Math.min(this.length, Math.max(before, Math.min(most, this.s + this.pace * dt)));
        const p = this.at(this.s);
        if (this.phase === 'summit') {
            // look around up there (A D)
            const turn = (input.left ? 1 : 0) - (input.right ? 1 : 0);
            player.heading += turn * 70 * dt;
        } else {
            // A D: look around (back to the way up as you climb on)
            const turn = this.phase === 'climb' ? (input.left ? 1 : 0) - (input.right ? 1 : 0) : 0;
            if (turn) this.look = Math.max(-150, Math.min(150, this.look + turn * 80 * dt));
            else if (this.pace > 0.3) this.look *= Math.max(0, 1 - dt * 1.5);
            const target = this.headingAt(this.s + 1) + this.look;
            const d = ((target - player.heading + 540) % 360) - 180;
            player.heading += d * Math.min(1, dt * 5);
        }
        player.groundVerticalSpeed = dt > 0 ? (p.y - player.y) / dt : 0;
        player.x = p.x; player.z = p.z; player.y = p.y;
        player.onDeck = '';
        player.walkSpeed = this.pace;
        player.speed = this.pace;
        player.walkCycle += (this.s - before) / 1.3;
    };

    // How far up you may go: behind him on the rope (all the way once
    // he's on the top), or where you are while he leads a step
    private mostS(): number {
        if (this.phase !== 'climb') return this.length;
        if (this.doing === 'lead') return Math.max(this.s, this.holdS);
        if (this.guideS >= this.length - 0.5) return this.length;
        return Math.max(this.s, this.guideS - CLOSE);
    }

    // how steep the ridge is at a point (0 a path, 1 a hand-over-hand step)
    private steepAt(s: number): number {
        const grade = (this.at(s + 3).y - this.at(s - 3).y) / 6;
        return Math.max(0, Math.min(1, (grade - 0.22) / 0.45));
    }

    // the hard parts, where he leads a rope length at a time: the
    // Moseley slabs, and from the Shoulder up the fixed ropes to the Roof
    private hardAt(s: number): boolean {
        for (let i = 0; i < this.marks.length; i++) {
            const m = this.marks[i];
            if (!HARD_PARTS.some(h => m.name.includes(h))) continue;
            const end = m.name.includes('SHOULDER') ? (this.marks[i + 1]?.s ?? m.s + HARD_LENGTH) : m.s + HARD_LENGTH;
            if (s >= m.s - 10 && s <= end) return true;
        }
        return false;
    }

    private say(text: string, time = 4.5) {
        this.talk = text;
        this.talkTime = time;
        this.callTime = 6;
    }

    // ---------- YOUR GUIDE LEADS ----------

    private guideClimbs(dt: number) {
        const gap = this.guideS - this.s;
        this.callTime -= dt;
        let pace = 0;
        if (this.rockT >= 0) {
            // (pressed against the rock too)
        } else if (this.doing === 'mark') {
            if (gap < CLOSE + 1.2) this.restTime -= dt;
            if (this.restTime <= 0) this.doing = 'climb';
        } else if (this.doing === 'belay') {
            if (gap < CLOSE + 0.8) {
                this.doing = 'climb';
                if (!this.hardAt(this.guideS + 3) && this.callTime < 0) this.say('YOUR GUIDE: "GOOD. EASIER NOW, WE MOVE TOGETHER."', 3.5);
            }
        } else if (this.doing === 'wait') {
            if (gap < ROPE - 3) this.doing = 'climb';
        } else if (this.doing === 'lead') {
            // up the step, a rope length; then he turns to hold the rope
            pace = GUIDE_STEEP;
            if (gap >= ROPE - 0.5 || !this.hardAt(this.guideS + 2) || this.guideS >= this.length) {
                this.doing = 'belay';
                this.say('YOUR GUIDE: "OK, I\'VE GOT YOU! CLIMB!"  ·  HOLD W TO CLIMB UP TO HIM', 5);
            }
        } else {
            pace = GUIDE_PACE * (1 - 0.45 * this.steepAt(this.guideS));
            const mark = this.marks[this.guideMark];
            if (mark && this.guideS >= mark.s) {
                this.guideMark++;
                this.doing = 'mark';
                this.restTime = MARK_REST;
                pace = 0;
            } else if (gap >= ROPE) {
                this.doing = 'wait';
                pace = 0;
                if (this.callTime < 0) this.say(this.breath < TIRED
                    ? 'YOUR GUIDE: "TAKE YOUR TIME. BREATHE. I\'LL WAIT."'
                    : 'YOUR GUIDE: "TIGHT ROPE! COME ON, KEEP UP."', 3.5);
            } else if (gap < CLOSE + 1.5 && this.hardAt(this.guideS + 3) && this.steepAt(this.guideS + 3) >= STEEP && this.guideS < this.length - 8) {
                // a steep step ahead: you wait, he goes first
                this.doing = 'lead';
                this.holdS = this.s;
                this.say('YOUR GUIDE: "STEEP STEP. WAIT HERE, I GO FIRST."', 4);
            }
        }
        this.guideS = Math.min(this.length, this.guideS + pace * dt);
    }

    // ---------- EACH FRAME ----------

    // Before the player moves: no skis, wing, wingsuit or jumps on the
    // ridge (the keys are taken away from the player)
    beforePlayer(input: PlayerInput) {
        if (this.phase === 'idle') return;
        input.feet = false; input.glide = false; input.wingsuit = false; input.jump = false; input.board = false;
    }

    update(dt: number, racing: boolean) {
        const keys = this.keys;
        this.keys = { enter: false, back: false, one: false, two: false, three: false };
        if (!this.meet || this.length <= 0) return;
        if (this.messageTime > 0) this.messageTime -= dt;

        switch (this.phase) {
            case 'idle': this.atMeetingPoint(keys.enter, racing); break;
            case 'toHut': this.goingToHut(dt); break;
            case 'climb': this.climbing(dt, keys); break;
            case 'summit': this.onTop(keys); break;
            case 'down': this.goingDown(dt); break;
        }
        this.updateGuide(dt);
    }

    private setHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }

    private setCard(text: string) {
        this.card.textContent = text;
        this.card.style.display = text ? 'flex' : 'none';
    }

    // At Schwarzsee: your guide waits by the station
    private atMeetingPoint(enter: boolean, racing: boolean) {
        const m = this.meet!;
        const near = Math.hypot(player.x - m.x, player.z - m.z) < REACH;
        const free = !racing && !player.riding && !player.airborne && !player.gliding && !player.wingsuit && player.speed < 3;
        if (!near || !free) { this.setHint(''); return; }
        if (!isOpen('climb')) { this.setHint(`MATTERHORN · 4,478 M\n${lockedText('climb')}`); return; }
        const weather = weatherAt();
        let text = `MATTERHORN · 4,478 M · BY THE HÖRNLI RIDGE WITH A MOUNTAIN GUIDE\nA NIGHT AT THE HÖRNLI HUT, UP AT 3:30 · ${formatChf(PRICE)} · PRESS ENTER`;
        if (weather === 'snowing' || weather === 'blizzard') text = 'YOUR GUIDE: "NOT IN THIS WEATHER. COME BACK WHEN IT CLEARS."';
        else if (this.messageTime > 0) text = this.message;
        this.setHint(text);
        if (!enter || weather === 'snowing' || weather === 'blizzard') return;
        if (career.chf < PRICE || !spend(PRICE)) {
            this.message = `THE GUIDE COSTS ${formatChf(PRICE)}: YOU HAVE ${formatChf(career.chf)}`;
            this.messageTime = 3;
            return;
        }
        this.setHint('');
        this.phase = 'toHut';
        this.timer = 0;
        this.s = 0;
        this.pace = 0;
        this.nextMark = 0;
    }

    // Up the path to the hut, dinner, a short night: told on a dark screen
    private goingToHut(dt: number) {
        this.timer += dt;
        const t = this.timer;
        if (t < 1) { setFade(t); return; }
        if (t - dt < 1) {
            setFade(1);
            setClock(EVENING);
            this.placeAt(this.startS);
            this.setCard('THE HÖRNLI HUT · 3,260 M\n\nTwo hours up the path from Schwarzsee.\nDinner with your guide, then early to bed.');
        }
        if (t > 5 && t - dt <= 5) {
            setClock(START);
            this.placeAt(this.startS);
            this.setCard('3:30 IN THE MORNING\n\nHeadlamps on, roped up.\nUp the Hörnli ridge in the dark: hold W to follow your guide.');
        }
        if (t > 9.5) {
            this.setCard('');
            setFade(Math.max(0, 1 - (t - 9.5) / 1.5));
            if (t > 11) {
                setFade(0);
                this.phase = 'climb';
                this.breath = 1;
                this.doing = 'climb';
                this.look = 0;
                this.guideMark = 0;
                this.callTime = 0;
                this.rockIn = this.nextRockfall();
                showTrick('THE HÖRNLI RIDGE · 1,200 M TO THE SUMMIT', 3);
            }
        }
    }

    // You at a point of the route, walking it (the walk is led from here)
    private placeAt(s: number) {
        this.s = s;
        const p = this.at(s);
        placePlayer(p.x, p.z, this.headingAt(s + 1), true);
        player.y = p.y;
        player.skisOnBack = true;           // (both hands free for the rock)
        setWalkLeader(this.lead);
        this.guideS = Math.min(this.length, s + AHEAD);
        snapCamera();
    }

    private climbing(dt: number, keys: typeof this.keys) {
        // moved away (the map, a helicopter, a restart): the climb is off
        const p = this.at(this.s);
        if (!player.climbing || Math.hypot(player.x - p.x, player.z - p.z) > LOST || !player.onFoot) { this.end(); return; }
        if (keys.back) { this.turnBack(); return; }

        // a landmark reached
        while (this.nextMark < this.marks.length && this.s >= this.marks[this.nextMark].s - 1) {
            const mark = this.marks[this.nextMark++];
            if (mark.name !== 'THE SUMMIT') showTrick(mark.name, 3.5);
            if (GUIDE_TALK[mark.name]) { this.talk = GUIDE_TALK[mark.name]; this.talkTime = 7; }
        }
        this.updateBreath(dt);
        this.updateRockfall(dt);
        if (this.skip < 0) this.guideClimbs(dt);
        if (this.s >= this.length - 0.5) { this.reachTop(); return; }

        // ENTER: skip to the next landmark (a quick fade; the time it
        // would really take passes)
        if (keys.enter && this.skip < 0 && this.nextMark < this.marks.length) { this.skip = this.marks[this.nextMark].s; this.timer = 0; }
        if (this.skip >= 0) {
            this.timer += dt;
            if (this.timer < 0.5) setFade(this.timer / 0.5);
            else if (this.timer - dt < 0.5) {
                const minutes = Math.round((this.skip - this.s) / REAL_PACE / 60);
                setClock((clockMinutes() + minutes) % 1440);
                this.s = Math.min(this.length, this.skip);
                this.guideS = Math.min(this.length, this.s + AHEAD);
                this.doing = 'climb';
                this.restTime = 0;
                while (this.guideMark < this.marks.length && this.marks[this.guideMark].s <= this.guideS) this.guideMark++;
                this.lead(0, { accelerate: false } as PlayerInput);
                snapCamera();
            } else {
                setFade(Math.max(0, 1 - (this.timer - 0.6) / 0.6));
                if (this.timer > 1.2) { setFade(0); this.skip = -1; }
            }
        }
        const left = this.length - this.s;
        const next = this.marks[this.nextMark];
        const where = `${next ? `${next.name === 'THE SUMMIT' ? 'THE SUMMIT' : next.name.split(' · ')[0]} IN ${Math.max(0, Math.round(next.s - this.s))} M` : ''} · ${Math.round(left)} M TO THE TOP`;
        const bars = Math.round(this.breath * 10);
        const breath = `BREATH ${'▮'.repeat(bars)}${'▯'.repeat(10 - bars)}${this.breath < TIRED ? ' · OUT OF BREATH: STOP TO REST' : ''}`;
        const gap = this.guideS - this.s;
        const slack = Math.max(0, Math.min(1, (ROPE - gap) / (ROPE - CLOSE)));
        const ropeBars = Math.round(slack * 10);
        const doing = this.doing === 'lead' ? 'YOUR GUIDE IS LEADING THE STEP ABOVE: WAIT FOR HIS CALL'
            : this.doing === 'belay' ? 'HE HAS YOU ON THE ROPE: CLIMB UP TO HIM'
            : this.doing === 'wait' ? 'TIGHT ROPE: HE IS WAITING FOR YOU'
            : this.doing === 'mark' ? 'HE WAITS FOR YOU HERE' : 'FOLLOW YOUR GUIDE';
        const rope = `ROPE ${'▮'.repeat(ropeBars)}${'▯'.repeat(10 - ropeBars)} ${gap >= ROPE - 1 ? 'TIGHT' : 'SLACK'} · ${doing}`;
        let top = where;
        if (this.rockT >= 0 && this.rockT < ROCKFALL_WARNING + ROCKFALL_PASS) top = 'ROCKFALL! LET GO OF W: PRESS YOURSELF AGAINST THE ROCK!';
        else if (this.talkTime > 0) top = this.talk;
        this.talkTime -= dt;
        this.setHint(`${top}\n${rope}\n${breath}\nHOLD W TO CLIMB · A D LOOK AROUND · SHIFT PUSH ON · ENTER SKIP AHEAD · X TURN BACK`);
    }

    private nextRockfall(): number {
        return ROCKFALL_EVERY[0] + Math.random() * (ROCKFALL_EVERY[1] - ROCKFALL_EVERY[0]);
    }

    // Breath: used climbing (more with SHIFT, more the higher), back resting
    private updateBreath(dt: number) {
        const high = 1 + Math.max(0, player.y - 3300) / 1000;     // (2.2x on the top)
        const fast = this.pace > PACE * 1.05;
        if (this.pace > 0.2) this.breath -= (fast ? BREATH_USE_FAST : BREATH_USE * (1 + player.scramble)) * high * dt;
        else this.breath += BREATH_BACK * dt;
        this.breath = Math.max(0, Math.min(1, this.breath));
        if (this.breath < TIRED && !this.tiredWarned) {
            this.tiredWarned = true;
            this.talk = 'YOUR GUIDE: "SLOW DOWN. STOP AND BREATHE, THE AIR IS THIN UP HERE."';
            this.talkTime = 5;
        }
        if (this.breath > 0.5) this.tiredWarned = false;
    }

    // Rockfall: the guide shouts, then a few stones bounce down the ridge
    // past you. Moving when they arrive: one hits you (your helmet saves
    // you, but it knocks the wind out of you)
    private updateRockfall(dt: number) {
        if (this.skip >= 0) return;
        if (this.rockT < 0) {
            // (not in the first part, at night by the hut)
            if (player.y < 3450) return;
            this.rockIn -= dt;
            if (this.rockIn > 0) return;
            this.rockT = 0;
            this.rockHit = false;
            this.startStones();
            this.shout();
            return;
        }
        const before = this.rockT;
        this.rockT += dt;
        // the moment they pass you
        if (before < ROCKFALL_WARNING && this.rockT >= ROCKFALL_WARNING) {
            if (this.pace > 0.25) {
                this.rockHit = true;
                this.breath = Math.min(this.breath, 0.05);
                setFade(0.35);
                showTrick('HIT BY A STONE! YOUR HELMET SAVED YOU', 3);
                this.thud();
            } else {
                showTrick('THE STONES WHIZZ PAST · WELL DONE', 2.5);
                earn(0, 15, 'ROCKFALL DODGED');
            }
        }
        if (this.rockHit) setFade(Math.max(0, 0.35 - (this.rockT - ROCKFALL_WARNING) * 0.4));
        this.flyStones(dt);
        if (this.rockT > ROCKFALL_WARNING + ROCKFALL_PASS) {
            if (this.rockHit) setFade(0);
            this.rockT = -1;
            this.rockIn = this.nextRockfall();
            player.pressedToRock = false;
            for (const r of this.rocks) r.enabled = false;
        }
    }

    // the stones start above you, a little to one side, so they bounce
    // past you down the ridge at the moment of ROCKFALL_WARNING
    private startStones() {
        const h = player.heading * Math.PI / 180;
        const fx = Math.sin(h), fz = Math.cos(h);      // (up the ridge)
        const side = Math.random() < 0.5 ? -1 : 1;
        this.rockFlight.length = 0;
        this.rocks.forEach((rock, i) => {
            const lateral = side * (1.8 + 1.2 * Math.random());
            const up = 20 + i * 3 + Math.random() * 4;
            const x = player.x + fx * up - fz * lateral, z = player.z + fz * up + fx * lateral;
            const y = this.ground.surfaceHeight(x, z) + 0.5;
            // (aimed to pass beside you after ROCKFALL_WARNING seconds)
            const t = ROCKFALL_WARNING + i * 0.15;
            const vx = (player.x - fz * lateral - x) / t, vz = (player.z + fx * lateral - z) / t;
            this.rockFlight.push({ x, y, z, vx, vy: 2, vz, spin: (Math.random() - 0.5) * 900 });
            rock.enabled = true;
            rock.setPosition(x, y, z);
        });
    }

    private flyStones(dt: number) {
        this.rocks.forEach((rock, i) => {
            const f = this.rockFlight[i];
            if (!f) return;
            f.vy -= 9.81 * dt;
            f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
            const ground = this.ground.surfaceHeight(f.x, f.z) + 0.2;
            // (bouncing off the rock)
            if (f.y < ground) { f.y = ground; f.vy = Math.abs(f.vy) * 0.55 + 2 + Math.random() * 2; }
            rock.setPosition(f.x, f.y, f.z);
            rock.rotateLocal(f.spin * dt, f.spin * 0.6 * dt, 0);
        });
    }

    // "STEIN!": the guide's shout, then the stones clattering down
    private shout() {
        const ctx = soundSystem();
        if (!ctx) return;
        const t = ctx.currentTime;
        // the shout: a short falling voice-like tone
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(330, t);
        osc.frequency.linearRampToValueAtTime(250, t + 0.45);
        const voice = ctx.createBiquadFilter();
        voice.type = 'bandpass';
        voice.frequency.value = 900;
        voice.Q.value = 2;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.12, t + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        osc.connect(voice).connect(g).connect(soundOutput());
        osc.start(t); osc.stop(t + 0.55);
        // the clatter: a burst of knocks
        for (let i = 0; i < 9; i++) this.knock(t + 0.6 + i * 0.17 + Math.random() * 0.1, 0.03 + i * 0.008);
    }

    private thud() {
        const ctx = soundSystem();
        if (ctx) this.knock(ctx.currentTime, 0.25);
    }

    private knock(at: number, volume: number) {
        const ctx = soundSystem();
        if (!ctx) return;
        const length = 0.08;
        const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 1200 + Math.random() * 1500;
        const g = ctx.createGain();
        g.gain.value = volume;
        src.connect(filter).connect(g).connect(soundOutput());
        src.start(at);
    }

    private reachTop() {
        // (a skip ahead may still have the screen faded: clear it)
        this.skip = -1;
        setFade(0);
        this.phase = 'summit';
        this.pace = 0;
        showTrick('MATTERHORN · 4,478 M · YOU\'RE ON TOP!', 5);
        player.scramble = 0;
        player.pressedToRock = false;
        this.rockT = -1;
        for (const r of this.rocks) r.enabled = false;
        earn(0, 600, 'THE MATTERHORN SUMMIT');
        career.matterhorn = (career.matterhorn ?? 0) + 1;
    }

    // On the summit: look around, then down (three ways)
    private onTop(keys: typeof this.keys) {
        if (!player.climbing || !player.onFoot) { this.end(); return; }
        this.setHint('THE SUMMIT OF THE MATTERHORN · 4,478 M · A D TO LOOK AROUND\n1 PARAGLIDE DOWN TO ZERMATT · 2 WINGSUIT OFF THE NORTH FACE · 3 CLIMB DOWN WITH YOUR GUIDE');
        if (keys.one) this.launch('wing');
        else if (keys.two) this.launch('suit');
        else if (keys.three || keys.back) this.turnBack();
    }

    // Off the top: under the wing towards Zermatt, or the wingsuit off
    // the north face (the skis go on your back: you land on your feet)
    private launch(how: 'wing' | 'suit') {
        const top = this.route[this.route.length - 1];
        const heading = how === 'wing' ? this.toZermatt : this.northFace;
        const h = heading * Math.PI / 180;
        const out = how === 'wing' ? 12 : 16;
        const x = top.x + Math.sin(h) * out, z = top.z + Math.cos(h) * out;
        this.end();
        this.guide.root.enabled = true;          // (he waves you off and climbs down)
        this.guideS = this.length;
        player.onFoot = false;
        player.skisOnBack = true;
        player.x = x; player.z = z;
        player.y = Math.max(top.y + 1, this.ground.surfaceHeight(x, z) + 3);
        player.heading = heading;
        player.airborne = true;
        player.airTime = 0;
        player.verticalVelocity = 0;
        player.crashTimer = 0;
        player.walkSpeed = 0;
        if (how === 'wing') {
            player.speed = 9;
            openWing(player);
            showTrick('OFF THE MATTERHORN! FLY DOWN TO ZERMATT', 4);
        } else {
            player.speed = 16;
            spreadWingsuit(player);
            showTrick('OFF THE NORTH FACE!  ·  G FOR THE PARACHUTE', 4);
        }
        snapCamera();
    }

    // Down with the guide (or turning back on the way up): told on a dark
    // screen, then you are at Schwarzsee
    private turnBack() {
        this.phase = 'down';
        this.timer = 0;
        setWalkLeader(null);
        this.setHint('');
    }

    private goingDown(dt: number) {
        this.timer += dt;
        const t = this.timer;
        if (t < 1) { setFade(t); return; }
        if (t - dt < 1) {
            setFade(1);
            const fromTop = this.s >= this.length - 1;
            // (down the same way: about as long as up, then the path)
            const hours = fromTop ? 5.5 : 1.5 + (this.s / this.length) * 4;
            setClock((clockMinutes() + Math.round(hours * 60)) % 1440);
            this.setCard(fromTop
                ? 'DOWN THE HÖRNLI RIDGE\n\nAbseiling the steep steps, carefully down the rest.\nBack at the Hörnli hut, then the path to Schwarzsee.'
                : 'YOU TURNED BACK\n\nYour guide takes you down to the Hörnli hut\nand on to Schwarzsee. The mountain will still be there.');
            const m = this.meet!;
            placePlayer(m.x - 8, m.z - 4, m.heading + 180, true);
            this.phase = 'down';
            this.guide.root.enabled = false;
            showRope(this.rope, false);
            snapCamera();
        }
        if (t > 5) {
            this.setCard('');
            setFade(Math.max(0, 1 - (t - 5) / 1.2));
            if (t > 6.2) { setFade(0); this.end(); }
        }
    }

    private end() {
        if (player.climbing && player.onFoot) player.skisOnBack = false;
        if (player.climbing) setWalkLeader(null);
        this.phase = 'idle';
        if (this.skip >= 0) setFade(0);
        this.skip = -1;
        player.scramble = 0;
        player.pressedToRock = false;
        this.rockT = -1;
        for (const r of this.rocks) r.enabled = false;
        this.setHint('');
        this.setCard('');
        showRope(this.rope, false);
        hideHeadlamp(this.lamp);
        hideHeadlamp(this.guideLamp);
    }

    // ---------- THE GUIDE, THE ROPE AND THE HEADLAMP ----------

    private readonly waist = new pc.Vec3();
    private readonly guideWaist = new pc.Vec3();

    private updateGuide(dt: number) {
        const g = this.guide;
        const climbing = this.phase === 'climb' || this.phase === 'summit' || (this.phase === 'toHut' && this.timer > 9.5);
        if (this.phase === 'idle') {
            // waiting at Schwarzsee (or, after a launch, left on the top)
            const m = this.meet!;
            const onTop = this.guideS >= this.length && Math.hypot(player.x - this.route[this.route.length - 1].x, player.z - this.route[this.route.length - 1].z) < 3000;
            if (onTop) {
                const p = this.at(this.length - 3);
                poseGuide(g, p.x, p.y, p.z, this.toZermatt, 0, 0);
            } else {
                this.guideS = 0;
                const near = Math.hypot(player.x - m.x, player.z - m.z) < 600;
                g.root.enabled = near;
                if (near) poseGuide(g, m.x, this.ground.surfaceHeight(m.x, m.z), m.z, m.heading + 180, 0, 0);
            }
            hideHeadlamp(this.lamp);
            hideHeadlamp(this.guideLamp);
            g.lamp.enabled = false;
            return;
        }
        g.root.enabled = climbing;
        showRope(this.rope, climbing);
        if (!climbing) return;

        // climbing he leads (guideClimbs); before that he stands a few
        // steps up from you
        if (this.phase !== 'climb') {
            const target = Math.min(this.length, this.s + AHEAD);
            this.guideS += Math.max(-1, Math.min(1, target - this.guideS)) * Math.min(1, dt * 3) * 3;
            if (Math.abs(this.guideS - target) > 15) this.guideS = target;
        }
        const step = this.guideS - this.lastGuideS;
        this.lastGuideS = this.guideS;
        const p = this.at(this.guideS);
        let heading = this.headingAt(this.guideS + 1);
        // stopped for you: he turns round to watch you come up (and to
        // take in the rope)
        const facing = this.phase === 'climb' && (this.doing === 'belay' || this.doing === 'wait' || this.doing === 'mark') && this.guideS - this.s > CLOSE + 0.6;
        const turn = facing ? 1 : 0;
        this.guideTurn += (turn - this.guideTurn) * Math.min(1, dt * 3);
        if (this.guideTurn > 0.01) {
            const back = Math.atan2(player.x - p.x, player.z - p.z) * 180 / Math.PI;
            const d = ((back - heading + 540) % 360) - 180;
            heading += d * this.guideTurn;
        }
        let gx = p.x, gz = p.z;
        if (this.phase === 'summit') {
            // beside you on top, a step aside
            const top = this.at(this.length);
            heading = this.toZermatt;
            const h = (heading + 90) * Math.PI / 180;
            gx = top.x + Math.sin(h) * 1.6; gz = top.z + Math.cos(h) * 1.6;
        }
        const ahead = this.at(this.guideS + 2);
        const slope = (ahead.y - p.y) / 2;
        poseGuide(g, gx, this.ground.surfaceHeight(gx, gz), gz, heading, step, this.guideTurn > 0.5 ? 0 : slope);

        // the rope: your harness to his (tight: straight; slack: hanging)
        this.waist.set(player.x, player.y + 0.95, player.z);
        this.guideWaist.set(gx, this.ground.surfaceHeight(gx, gz) + 0.95, gz);
        const slack = ROPE - this.waist.distance(this.guideWaist);
        hangRope(this.rope, this.waist, this.guideWaist, Math.max(0.04, Math.min(1.2, slack * 0.16)));

        // headlamps in the dark: yours up the ridge where you're going
        // (bobbing a little with your steps), his ahead of him, or down
        // at you when he's turned round
        const dark = nightLightsOn();
        g.lamp.enabled = dark > 0.3;
        const h = player.heading * Math.PI / 180;
        const bob = Math.sin(player.walkCycle * Math.PI * 2) * 0.03 * Math.min(1, this.pace);
        this.lampFrom.set(player.x + Math.sin(h) * 0.16, player.y + 1.73 + bob, player.z + Math.cos(h) * 0.16);
        if (this.phase === 'summit' || Math.abs(this.look) > 12) {
            const x = player.x + Math.sin(h) * 9, z = player.z + Math.cos(h) * 9;
            this.lampAt.set(x, this.ground.surfaceHeight(x, z) + 0.5, z);
        } else {
            const ahead = this.at(this.s + 7 + player.scramble * -3);
            this.lampAt.set(ahead.x, ahead.y + 0.4 + bob * 4, ahead.z);
        }
        aimHeadlamp(this.lamp, this.lampFrom, this.lampAt, dark, dt);
        g.lamp.getWorldTransform().getTranslation(this.guideFrom);
        if (this.guideTurn > 0.5) this.guideAt.set(player.x, player.y + 1.1, player.z);
        else {
            const ahead = this.at(this.guideS + 6);
            this.guideAt.set(ahead.x, ahead.y + 0.3, ahead.z);
        }
        aimHeadlamp(this.guideLamp, this.guideFrom, this.guideAt, dark, dt);
    }

    private look = 0;               // degrees you've turned to look around
    private lastGuideS = 0;
    private guideTurn = 0;
    private readonly lampFrom = new pc.Vec3();
    private readonly lampAt = new pc.Vec3();
    private readonly guideFrom = new pc.Vec3();
    private readonly guideAt = new pc.Vec3();

    // For the map: the meeting point (Schwarzsee)
    meetingPoint(): { x: number; z: number } | null {
        return this.meet && this.phase === 'idle' ? { x: this.meet.x, z: this.meet.z } : null;
    }
}
