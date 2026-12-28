import { player } from '../player';
import { hasInternational } from '../liftPass';
import { inItaly } from './border.ts';
import { COLORS } from './resortMap.ts';
import type { ResortGround } from './resortGround.ts';
import type { ResortLifts } from './resortLifts.ts';
import type { ResortRailways } from './resortRailways.ts';
import { RouteFinder, type Leg, type Route } from './routeFinder.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// DIRECTIONS TO YOUR PIN
// The way there (routeFinder.ts), and where you are along it: which step
// you're on and what comes next. Take another way than it says and, like
// a car's navigation, it finds a new one from where you are.
// --------------------------------------------------

const LOST = 130;                   // metres from the way...
const LOST_TIME = 4;                // ...for this many seconds: a new way
const AT_LIFT = 55;                 // metres from a lift's queue: that's the step now
const LOOK_AHEAD = 45;              // metres along the way: where the arrow points

const metres = (d: number) => d >= 1000 ? `${(d / 1000).toFixed(1)} KM` : `${d > 100 ? Math.round(d / 10) * 10 : Math.max(5, Math.round(d / 5) * 5)} M`;
const escape = (text: string) => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const dot = (leg: Leg) => leg.difficulty ? `<i class="way-dot" style="background:${COLORS[leg.difficulty]}"></i>` : '';

export class Directions {
    private readonly ground: ResortGround;
    private readonly lifts: ResortLifts;
    private readonly railways: ResortRailways;
    private finder: RouteFinder | null = null;
    private to: { x: number; z: number } | null = null;
    route: Route | null = null;
    step = 0;                       // the leg you're on
    private along = 0;              // how far down it (metres)
    private lost = 0;
    private check = 0;
    private shut = '';              // which lifts of the way were closed when it was found
    private last = { x: 0, z: 0 };

    constructor(ground: ResortGround, lifts: ResortLifts, railways: ResortRailways) {
        this.ground = ground;
        this.lifts = lifts;
        this.railways = railways;
    }

    // Where to (null: nowhere)
    aim(to: { x: number; z: number } | null) {
        this.to = to;
        this.route = null;
        this.lost = 0;
        if (to) this.find();
    }

    private find() {
        if (!this.to) return;
        this.finder ??= new RouteFinder(this.ground, this.lifts, this.railways);
        this.route = this.finder.find(player.x, player.z, this.to.x, this.to.z);
        this.step = 0;
        this.along = 0;
        this.lost = 0;
        this.shut = this.closedOnes();
        this.last = { x: player.x, z: player.z };
    }

    private closedOnes(): string {
        return (this.route?.legs ?? []).map(l => l.line && !this.lifts.openNow(l.line) ? l.name : '').join() + hasInternational();
    }

    // Follow you along the way
    update(dt: number) {
        if (!this.to) return;
        // (put down somewhere else: from there)
        const jumped = Math.hypot(player.x - this.last.x, player.z - this.last.z) > 250;
        this.last = { x: player.x, z: player.z };
        if (!this.route) { this.find(); return; }
        // (flying: a new way once you've landed)
        if (player.inHeli || player.gliding || player.wingsuit) { this.lost = LOST_TIME; return; }
        if (player.airborne) return;

        // the nearest place on the leg you're on, or one of the next ones
        const { legs } = this.route;
        const riding = player.riding || player.towed >= 0;
        let best = Infinity, step = this.step, along = this.along;
        for (let i = this.step; i < Math.min(legs.length, this.step + 3); i++) {
            const leg = legs[i], lifted = leg.kind === 'lift' || leg.kind === 'train';
            if (riding !== lifted) continue;
            const near = nearestOn(leg.points, player.x, player.z);
            // (never skipping on to a later leg just because it's a little
            // nearer: pistes run side by side, and under the lifts)
            const far = near.distance + (i - this.step) * 25;
            if (far < best) { best = far; step = i; along = near.along; }
        }
        if (best < LOST) {
            this.lost = 0;
            this.step = step;
            this.along = along;
        } else if (!riding) this.lost += dt;
        this.check -= dt;
        if (this.check <= 0) {
            this.check = 5;
            // (a lift on the way has opened or closed)
            if (!riding && this.closedOnes() !== this.shut) this.lost = LOST_TIME;
        }
        if (!riding && (this.lost >= LOST_TIME || (jumped && best >= LOST))) this.find();
    }

    // How far to the end of this leg
    private get left(): number {
        const leg = this.route?.legs[this.step];
        return leg ? Math.max(0, leg.length - this.along) : 0;
    }

    // Minutes still to go, about
    get minutes(): number {
        const legs = this.route?.legs ?? [], leg = legs[this.step];
        if (!leg) return 0;
        const rest = legs.slice(this.step + 1).reduce((sum, l) => sum + l.seconds, 0);
        return Math.max(1, Math.round((rest + leg.seconds * this.left / (leg.length || 1)) / 60));
    }

    // Where the arrow points: a little further along the way
    get ahead(): { x: number; z: number } | null {
        const legs = this.route?.legs, leg = legs?.[this.step];
        if (!legs || !leg) return null;
        let d = this.along + LOOK_AHEAD, points = leg.points;
        const next = legs[this.step + 1];
        if (d > leg.length && next && next.kind !== 'lift' && next.kind !== 'train') { d -= leg.length; points = next.points; }
        for (let i = 1; i < points.length; i++) {
            const [ax, az] = points[i - 1], [bx, bz] = points[i], long = Math.hypot(bx - ax, bz - az);
            if (d <= long) return { x: ax + (bx - ax) * d / (long || 1), z: az + (bz - az) * d / (long || 1) };
            d -= long;
        }
        const end = points[points.length - 1];
        return { x: end[0], z: end[1] };
    }

    // What to do now, and what after that
    nowHtml(): string {
        const legs = this.route?.legs;
        if (!legs || !legs[this.step]) return '';
        let i = this.step;
        const riding = player.riding || player.towed >= 0;
        // (at the lift: taking it is the thing to do now)
        const coming = legs[i + 1];
        if (!riding && coming && (coming.kind === 'lift' || coming.kind === 'train') && this.left < AT_LIFT) i++;
        // (just got off it, at the top: on to the next step)
        const lifted = legs[i].kind === 'lift' || legs[i].kind === 'train';
        if (!riding && lifted && i === this.step && this.along > legs[i].length * 0.7) {
            if (!coming) return '<div class="way-now">YOUR PIN IS RIGHT HERE</div>';
            i++;
        }
        const now = legs[i], next = legs[i + 1];
        const far = i === this.step && !riding ? ` · ${metres(this.left)}` : '';
        const then = next ? `<span class="way-then">THEN ${this.words(next, i + 1, true)}</span>` : '';
        const text = riding && i === this.step
            ? now.kind === 'train' ? `GET OFF AT ${escape(now.to.toUpperCase())}` : 'RIDE TO THE TOP'
            : this.words(now, i, false);
        return `<div class="way-now">${text}${far}</div>${then}`;
    }

    // One leg in words
    private words(leg: Leg, i: number, short: boolean): string {
        const name = escape(leg.name.toUpperCase());
        if (leg.kind === 'lift') {
            const line = leg.line!;
            const note = !this.lifts.openNow(line) ? ' (CLOSED NOW)' : inItaly(line.bx, line.bz) && !hasInternational() ? ' (INTERNATIONAL PASS)' : '';
            return `${short ? '' : 'TAKE '}THE ${name}${note}`;
        }
        if (leg.kind === 'train') return `${short ? '' : 'TAKE '}THE ${name} TO ${escape(leg.to.toUpperCase())}`;
        if (leg.kind === 'piste') return `${short ? '' : leg.climb > 5 ? 'ALONG ' : 'SKI '}${dot(leg)}${name}`;
        // (off the pistes)
        const next = this.route!.legs[i + 1];
        const to = !next ? 'YOUR PIN' : next.kind === 'piste' ? escape(next.name.toUpperCase()) : `THE ${escape(next.name.toUpperCase())}`;
        if (leg.climb > 15 && leg.climb > leg.length * 0.05) return `CLIMB TO ${to}`;
        return leg.climb < -15 && leg.climb < -leg.length * 0.08 && !short ? `SKI OFF-PISTE TO ${to}` : `GO TO ${to}`;
    }

    // All of it, for the map: a line for each leg still to go
    listHtml(): string {
        const legs = this.route?.legs;
        if (!legs) return '';
        const rows = legs.map((leg, i) => ({ leg, i })).slice(this.step).map(({ leg, i }) =>
            `<li>${this.words(leg, i, false)} <em>${metres(i === this.step ? this.left : leg.length)}</em></li>`);
        return `<b>THE WAY TO YOUR PIN</b><span>ABOUT ${this.minutes} MIN</span><ol>${rows.join('')}</ol>`;
    }

    // The legs still to go, for drawing: from where you are
    lines(): { leg: Leg; points: Point[] }[] {
        const legs = this.route?.legs ?? [];
        return legs.slice(this.step).map((leg, k) => {
            if (k) return { leg, points: leg.points };
            const points: Point[] = [[player.x, player.z]];
            let d = 0;
            leg.points.forEach((p, i) => {
                if (i) d += Math.hypot(p[0] - leg.points[i - 1][0], p[1] - leg.points[i - 1][1]);
                if (d > this.along) points.push(p);
            });
            return { leg, points };
        });
    }
}

function nearestOn(points: Point[], x: number, z: number): { distance: number; along: number } {
    let best = { distance: Infinity, along: 0 }, d = 0;
    for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1], lx = points[i][0] - ax, lz = points[i][1] - az, long = Math.hypot(lx, lz);
        const t = long ? Math.max(0, Math.min(1, ((x - ax) * lx + (z - az) * lz) / (long * long))) : 0;
        const distance = Math.hypot(x - ax - lx * t, z - az - lz * t);
        if (distance < best.distance) best = { distance, along: d + long * t };
        d += long;
    }
    return best;
}
