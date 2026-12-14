import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { isMenuOpen, openJobs } from '../menu';
import { showTrick } from '../hud';
import { career, earn, levelOf } from '../career';
import { registerJobs, type JobOffer } from '../jobs';
import { pointOnLine, type Line, type Person, type ResortSkiers } from './resortSkiers.ts';
import type { ResortGround } from './resortGround.ts';
import type { Place } from './villageData.ts';
import type { Point } from './types.ts';

// --------------------------------------------------
// JOBS ON THE MOUNTAIN (what jobs there are: see jobs.ts)
// The job board offers a few jobs near you. The one you take shows a
// column of light where to go (and a pin on the maps), and a line at
// the top of the screen with what to do, how far it is and which way.
// --------------------------------------------------

const OFFER_LIFE = 300;             // seconds before the board has new offers
const NEAR = 6000;                  // metres: offers start within this of you (if there are any)

// ski school
const KIDS = 5;
const KID_SPEED = 6;                // m/s (about 22 km/h: little legs)
const KID_SPACING = 2.6;            // metres between kids in the line
const MEET_REACH = 15;              // metres from the meeting point to start the lesson
const SHOW_KIDS = 250;              // metres: the class is waiting (drawn) when you're this close
const FINISH_REACH = 35;
const GATHERED = 20;                // metres of trail between you and the first kid: all together
const TOO_FAR = 70;                 // metres ahead of your class: too fast
const STAR_EVERY = 6;               // seconds too far ahead cost a star
const LOST = 250;                   // metres ahead: you've lost them

// piste patrol
const CHECK_SPACING = 120;
const CHECK_REACH = 6;              // metres beyond the piste's half-width

// courier
const PICKUP_REACH = 14;
const DROP_REACH = 18;
// What each kind of village shop sends up the mountain
const GOODS: Record<string, string[]> = {
    bakery: ['fresh bread and croissants', 'a tray of apple strudel'],
    supermarket: ['fresh vegetables', 'a box of raclette cheese', 'the week\'s groceries'],
    convenience: ['fresh vegetables', 'a box of raclette cheese'],
    wholesale: ['sacks of potatoes', 'a box of raclette cheese'],
    deli: ['air-dried Valais ham', 'a wheel of mountain cheese'],
    chocolate: ['a box of Swiss chocolates'],
    confectionery: ['a box of Swiss chocolates'],
    newsagent: ['the newspapers'],
    laundry: ['clean tablecloths and towels'],
    bar: ['a crate of Valais wine'],
    sports: ['a repaired pair of skis', 'a box of rental helmets']
};

type Kind = 'school' | 'patrol' | 'courier';

interface Offer extends JobOffer {
    kind: Kind;
    line?: Line;                    // school, patrol
    from?: { name: string; x: number; z: number };   // courier
    to?: { name: string; x: number; z: number };
    par?: number;                   // courier: seconds for the quick bonus
    start: Point;
}

type Step = 'meet' | 'lead' | 'check' | 'pickup' | 'deliver';

interface Job {
    offer: Offer;
    step: Step;
    target: { x: number; z: number };
    // ski school
    kids: Person[];
    trail: { x: number; z: number; d: number }[];
    trailLength: number;
    classAt: number;                // how far along your trail the first kid is
    stars: number;
    tooFast: number;                // seconds too far ahead (towards losing a star)
    // piste patrol
    checks: { x: number; z: number; half: number; done: boolean }[];
    // courier
    clock: number;
}

export class ResortJobs {
    private readonly ground: ResortGround;
    private readonly skiers: ResortSkiers;
    private readonly pickups: { name: string; x: number; z: number; goods: string[] }[] = [];
    private readonly huts: { name: string; x: number; z: number; altitude: number }[] = [];
    private offers: Offer[] = [];
    private offeredAt = -Infinity;
    private clock = 0;
    private job: Job | null = null;
    private leaving: { kids: Person[]; time: number } | null = null;     // the class after the lesson
    private readonly hud: HTMLDivElement;
    private shownHud = '';
    private readonly beacon: pc.Entity;
    private readonly beaconMaterial: pc.StandardMaterial;
    private lastX = 0;
    private lastZ = 0;
    private open = false;

    constructor(ground: ResortGround, skiers: ResortSkiers, places: Place[], middle: Point) {
        this.ground = ground;
        this.skiers = skiers;
        // where deliveries come from (the village's shops and kitchens) and
        // go to (the restaurants and huts up on the mountain, by a piste)
        for (const place of places) {
            if (!place.name) continue;
            const [x, z] = place.point;
            const fromMiddle = Math.hypot(x - middle[0], z - middle[1]);
            const goods = GOODS[place.kind === 'shop' ? place.detail : place.kind];
            if (goods && fromMiddle < 900) this.pickups.push({ name: place.name, x, z, goods });
            if (['hut', 'restaurant'].includes(place.kind) && fromMiddle < 7000) {
                const altitude = ground.surfaceHeight(x, z);
                if (altitude > 1900 && this.byPiste(x, z)) this.huts.push({ name: place.name, x, z, altitude });
            }
        }

        this.hud = document.createElement('div');
        this.hud.className = 'job-hud';
        document.querySelector('#hud')!.appendChild(this.hud);

        // a column of light over where to go
        const material = new pc.StandardMaterial();
        material.diffuse = new pc.Color(0, 0, 0);
        material.emissive = new pc.Color(1, 0.78, 0.25);
        material.blendType = pc.BLEND_ADDITIVE;
        material.opacity = 0.55;
        material.depthWrite = false;
        material.cull = pc.CULLFACE_NONE;
        material.update();
        this.beaconMaterial = material;
        this.beacon = new pc.Entity('Job beacon');
        this.beacon.addComponent('render', { type: 'cylinder', material, castShadows: false, receiveShadows: false });
        this.beacon.enabled = false;
        app.root.addChild(this.beacon);

        registerJobs({
            offers: () => this.boardOffers(),
            current: () => this.job ? { title: this.job.offer.title, objective: this.objective(this.job) } : null,
            take: id => this.take(id),
            quit: () => this.end('JOB GIVEN UP')
        });
        window.addEventListener('keydown', event => {
            if (event.key.toLowerCase() === 'j' && !event.repeat && !isMenuOpen()) this.open = true;
        });
        console.log(`ALPINE: jobs: ${this.pickups.length} places to pick up from, ${this.huts.length} mountain restaurants to deliver to`);
    }

    // Is there a piste within ~40 m?
    private byPiste(x: number, z: number): boolean {
        for (let r = 0; r <= 40; r += 20) {
            for (let k = 0; k < (r ? 8 : 1); k++) {
                const a = k / 8 * Math.PI * 2;
                if (this.ground.pisteHit(x + Math.cos(a) * r, z + Math.sin(a) * r)) return true;
            }
        }
        return false;
    }

    // ---------- THE JOB BOARD ----------

    private boardOffers(): Offer[] {
        if (this.clock - this.offeredAt > OFFER_LIFE || !this.offers.length) this.makeOffers();
        for (const offer of this.offers) offer.metres = Math.hypot(offer.start[0] - player.x, offer.start[1] - player.z);
        return this.offers;
    }

    private makeOffers() {
        this.offeredAt = this.clock;
        const lines = this.skiers.pisteLines;
        const topOf = (line: Line) => pointOnLine(line.path, line.downhill > 0 ? 0 : line.length);
        // (a few of the nearest, picked at random)
        const near = <T>(list: T[], at: (t: T) => Point, count: number): T[] => {
            const sorted = list.map(t => ({ t, d: Math.hypot(at(t)[0] - player.x, at(t)[1] - player.z) })).sort((a, b) => a.d - b.d);
            const within = sorted.filter(s => s.d < NEAR);
            const pool = (within.length >= count ? within : sorted).slice(0, Math.max(count * 4, 12)).map(s => s.t);
            const out: T[] = [];
            while (out.length < count && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
            return out;
        };
        const named = (line: Line) => line.shape.info.name || 'the piste';
        const offers: Offer[] = [];

        const easy = lines.filter(l => ['green', 'blue'].includes(l.shape.info.difficulty) && l.length > 400 && l.length < 1400);
        for (const line of near(easy, l => { const p = topOf(l); return [p.x, p.z]; }, 2)) {
            const top = topOf(line);
            offers.push({
                id: `school ${line.shape.piste.id}`, kind: 'school', line, start: [top.x, top.z], metres: 0,
                title: `SKI SCHOOL · ${named(line)}`,
                description: `Meet a class of ${KIDS} kids at the top of ${named(line)} and lead them down (${(line.length / 1000).toFixed(1)} km). Ski slowly: they follow your tracks and can't keep up. Don't knock one over.`,
                pay: round5(90 + line.length * 0.1), reputation: Math.round(50 + line.length * 0.05), level: 1
            });
        }

        const patrol = lines.filter(l => ['blue', 'red', 'black'].includes(l.shape.info.difficulty) && l.length > 600 && l.length < 2500);
        const hard: Record<string, number> = { blue: 1, red: 1.3, black: 1.7 };
        const levels: Record<string, number> = { blue: 1, red: 2, black: 3 };
        for (const line of near(patrol, l => { const p = topOf(l); return [p.x, p.z]; }, 2)) {
            const top = topOf(line);
            const f = hard[line.shape.info.difficulty];
            const checks = Math.floor(line.length / CHECK_SPACING) + 1;
            offers.push({
                id: `patrol ${line.shape.piste.id}`, kind: 'patrol', line, start: [top.x, top.z], metres: 0,
                title: `PISTE PATROL · ${named(line)}`,
                description: `Check the nets, signs and poles along all of ${named(line)} (${(line.length / 1000).toFixed(1)} km, ${line.shape.info.difficulty}): ski it from the top and pass all ${checks} checkpoints.`,
                pay: round5((50 + line.length * 0.06) * f), reputation: Math.round((40 + line.length * 0.04) * f), level: levels[line.shape.info.difficulty]
            });
        }

        if (this.pickups.length && this.huts.length) {
            const from = this.pickups[Math.floor(Math.random() * this.pickups.length)];
            const to = near(this.huts, h => [h.x, h.z], 1)[0] ?? this.huts[Math.floor(Math.random() * this.huts.length)];
            const climb = to.altitude - this.ground.surfaceHeight(from.x, from.z);
            const distance = Math.hypot(to.x - from.x, to.z - from.z) + Math.max(0, climb) * 3;
            const goods = from.goods[Math.floor(Math.random() * from.goods.length)];
            const par = Math.round((distance / 3 + 300) / 30) * 30;
            offers.push({
                id: `courier ${from.name} ${to.name}`, kind: 'courier', from, to, par, start: [from.x, from.z], metres: 0,
                title: `COURIER · ${to.name}`,
                description: `Take ${goods} from ${from.name} in the village up to ${to.name} (${Math.round(to.altitude)} m). There in under ${Math.round(par / 60)} min: +50%.`,
                pay: round5((50 + distance * 0.025) * 1.5), reputation: Math.round(40 + distance * 0.01), level: 1
            });
        }
        this.offers = offers;
    }

    private take(id: string): string {
        if (this.job) return 'Finish or give up your job first.';
        const offer = this.offers.find(o => o.id === id);
        if (!offer) return 'That job is gone.';
        if (levelOf(career.reputation).level < offer.level) return `You need to be level ${offer.level} for this job.`;
        const job: Job = {
            offer, step: 'meet', target: { x: offer.start[0], z: offer.start[1] },
            kids: [], trail: [], trailLength: 0, classAt: 0, stars: 3, tooFast: 0,
            checks: [], clock: 0
        };
        if (offer.kind === 'patrol') {
            job.step = 'check';
            const line = offer.line!;
            for (let d = 0; d <= line.length + 1; d += CHECK_SPACING) {
                const p = pointOnLine(line.path, line.downhill > 0 ? Math.min(d, line.length) : Math.max(0, line.length - d));
                job.checks.push({ x: p.x, z: p.z, half: p.half, done: false });
            }
            const last = pointOnLine(line.path, line.downhill > 0 ? line.length : 0);
            const end = job.checks[job.checks.length - 1];
            if (Math.hypot(end.x - last.x, end.z - last.z) > 40) job.checks.push({ x: last.x, z: last.z, half: last.half, done: false });
        }
        if (offer.kind === 'courier') job.step = 'pickup';
        this.job = job;
        // (that offer is gone from the board)
        this.offers = this.offers.filter(o => o !== offer);
        showTrick('JOB TAKEN', 2);
        return '';
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, racing: boolean) {
        this.clock += dt;
        if (this.open) {
            this.open = false;
            openJobs();
        }
        this.updateLeaving(dt);
        const job = this.job;
        const jumped = Math.hypot(player.x - this.lastX, player.z - this.lastZ) > 60;
        this.lastX = player.x;
        this.lastZ = player.z;
        if (!job) {
            this.beacon.enabled = false;
            this.setHud('');
            return;
        }
        if (job.offer.kind === 'school') this.school(job, dt, jumped);
        else if (job.offer.kind === 'patrol') this.patrol(job);
        else this.courier(job, dt);
        if (this.job !== job) return;
        this.showBeacon(job);
        this.showHud(job, racing);
    }

    // ---------- SKI SCHOOL ----------

    private school(job: Job, dt: number, jumped: boolean) {
        const line = job.offer.line!;
        const top = pointOnLine(line.path, line.downhill > 0 ? 0 : line.length);
        const bottom = pointOnLine(line.path, line.downhill > 0 ? line.length : 0);
        const toPlayer = (x: number, z: number) => Math.hypot(x - player.x, z - player.z);

        if (job.step === 'meet') {
            job.target = { x: top.x, z: top.z };
            const d = toPlayer(top.x, top.z);
            // the class waits at the top, in a row across the piste
            if (d < SHOW_KIDS && !job.kids.length) {
                const dx = top.dirX * line.downhill, dz = top.dirZ * line.downhill;
                for (let i = 0; i < KIDS; i++) {
                    const kid = this.skiers.makeKid(i);
                    const side = (i - (KIDS - 1) / 2) * 1.6;
                    kid.snap(top.x - dz * side + dx * 3, top.z + dx * side + dz * 3, Math.atan2(dx, dz) * 180 / Math.PI);
                    job.kids.push(kid);
                }
            }
            this.showKids(job, dt);
            const free = !player.riding && !player.onCarpet && player.towed < 0 && !player.airborne;
            if (d < MEET_REACH && free && player.speed < 4) {
                // the lesson starts: the kids line up behind you
                job.step = 'lead';
                const h = player.heading * Math.PI / 180;
                const fx = Math.sin(h), fz = Math.cos(h);
                job.trail = [];
                job.trailLength = 0;
                for (let k = 0; k <= 16; k++) this.addTrail(job, player.x - fx * (16 - k), player.z - fz * (16 - k));
                job.classAt = job.trailLength - KID_SPACING;
                job.tooFast = 0;
                showTrick('LESSON STARTED · LEAD THEM DOWN, SLOWLY', 3);
            }
            return;
        }

        // leading the class down
        job.target = { x: bottom.x, z: bottom.z };
        if (player.riding || player.onCarpet || player.towed >= 0 || jumped) {
            this.end('YOU LEFT YOUR CLASS · JOB FAILED');
            return;
        }
        this.addTrail(job, player.x, player.z);
        const kidDown = job.kids.some(k => k.down > 0 || k.standing < 1);
        const want = job.trailLength - KID_SPACING;
        if (!kidDown) job.classAt += Math.min(KID_SPEED * dt, Math.max(0, want - job.classAt));
        // (forget the trail behind the last kid)
        const keep = job.classAt - (KIDS + 2) * KID_SPACING;
        while (job.trail.length > 2 && job.trail[1].d < keep) job.trail.shift();

        const gap = job.trailLength - job.classAt;
        if (gap > LOST) {
            this.end('YOU LOST YOUR CLASS · JOB FAILED');
            return;
        }
        if (gap > TOO_FAR) {
            job.tooFast += dt;
            if (job.tooFast > STAR_EVERY) {
                job.tooFast = 0;
                this.loseStar(job, 'TOO FAST FOR THE KIDS · -1 STAR');
            }
        } else {
            job.tooFast = Math.max(0, job.tooFast - dt * 0.5);
        }
        // skiing into one of them
        if (player.speed > 2.5 && !player.onFoot && !player.airborne) {
            const rad = player.heading * Math.PI / 180;
            for (const kid of job.kids) {
                if (kid.down > 0 || kid.standing < 1 || toPlayer(kid.x, kid.z) > 0.9) continue;
                kid.knock(Math.sin(rad) * player.speed, Math.cos(rad) * player.speed);
                player.speed *= 0.85;
                this.loseStar(job, 'YOU KNOCKED OVER A KID · -1 STAR');
            }
        }
        if (!this.job) return;
        this.showKids(job, dt);
        // all down at the bottom, and the class with you
        if (toPlayer(bottom.x, bottom.z) < FINISH_REACH && gap < GATHERED && player.speed < 3) {
            const share = [0, 0.4, 0.7, 1][job.stars];
            this.complete(job, share, `LESSON DONE · ${'★'.repeat(job.stars)}${'☆'.repeat(3 - job.stars)}`);
        }
    }

    private loseStar(job: Job, message: string) {
        job.stars--;
        if (job.stars <= 0) {
            this.end("THE PARENTS COMPLAINED · JOB FAILED");
            return;
        }
        showTrick(message, 2.5);
    }

    // Each kid on its spot in the line (or waiting, or getting up)
    private showKids(job: Job, dt: number) {
        const far = Math.hypot(job.target.x - player.x, job.target.z - player.z) > 600 && job.step === 'meet';
        job.kids.forEach((kid, i) => {
            kid.root.enabled = !far;
            if (far) return;
            if (job.step === 'lead') {
                const spot = this.trailPoint(job, job.classAt - i * KID_SPACING);
                if (!kid.updateDown(dt) && kid.standing >= 1) {
                    kid.moveTo(spot.x, spot.z, dt, KID_SPEED);
                } else if (kid.down <= 0) {
                    kid.x += (spot.x - kid.x) * 0.1;
                    kid.z += (spot.z - kid.z) * 0.1;
                }
            }
            kid.place(this.ground, dt);
        });
    }

    private addTrail(job: Job, x: number, z: number) {
        const last = job.trail[job.trail.length - 1];
        if (last) {
            const step = Math.hypot(x - last.x, z - last.z);
            if (step < 0.5) return;
            job.trailLength += step;
        }
        job.trail.push({ x, z, d: job.trailLength });
    }

    private trailPoint(job: Job, d: number): { x: number; z: number } {
        const trail = job.trail;
        if (d <= trail[0].d) return trail[0];
        for (let i = 1; i < trail.length; i++) {
            if (trail[i].d >= d) {
                const a = trail[i - 1], b = trail[i];
                const t = (d - a.d) / ((b.d - a.d) || 1);
                return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
            }
        }
        return trail[trail.length - 1];
    }

    // After the lesson the kids stay a little while, then go
    private updateLeaving(dt: number) {
        if (!this.leaving) return;
        this.leaving.time -= dt;
        for (const kid of this.leaving.kids) {
            kid.updateDown(dt);
            kid.place(this.ground, dt);
        }
        if (this.leaving.time <= 0) {
            for (const kid of this.leaving.kids) kid.remove();
            this.leaving = null;
        }
    }

    // ---------- PISTE PATROL ----------

    private patrol(job: Job) {
        for (const check of job.checks) {
            if (check.done || player.riding) continue;
            if (Math.hypot(check.x - player.x, check.z - player.z) < check.half + CHECK_REACH) {
                check.done = true;
                const done = job.checks.filter(c => c.done).length;
                if (done < job.checks.length) showTrick(`CHECKPOINT ${done} / ${job.checks.length}`, 1.2);
            }
        }
        const next = job.checks.find(c => !c.done);
        if (!next) {
            this.complete(job, 1, 'PISTE CHECKED');
            return;
        }
        job.target = { x: next.x, z: next.z };
    }

    // ---------- COURIER ----------

    private courier(job: Job, dt: number) {
        const { from, to, par } = job.offer;
        const near = (p: { x: number; z: number }, reach: number) => Math.hypot(p.x - player.x, p.z - player.z) < reach && !player.riding;
        if (job.step === 'pickup') {
            job.target = from!;
            if (near(from!, PICKUP_REACH)) {
                job.step = 'deliver';
                job.clock = 0;
                showTrick('PICKED UP · NOW UP THE MOUNTAIN', 2.5);
            }
            return;
        }
        job.clock += dt;
        job.target = to!;
        if (near(to!, DROP_REACH)) {
            const quick = job.clock <= par!;
            // (the offer's pay includes the quick bonus)
            this.complete(job, quick ? 1 : 1 / 1.5, quick ? 'DELIVERED · QUICK BONUS' : 'DELIVERED');
        }
    }

    // ---------- THE END OF A JOB ----------

    private complete(job: Job, share: number, message: string) {
        const chf = round5(job.offer.pay * share);
        const reputation = Math.round(job.offer.reputation * Math.max(0.5, share));
        career.stats.jobs++;
        this.finishJob();
        earn(chf, reputation, message);
        // a new board after a job
        this.offeredAt = -Infinity;
    }

    private end(message: string) {
        if (!this.job) return;
        this.finishJob();
        showTrick(message, 3);
    }

    private finishJob() {
        const job = this.job;
        if (!job) return;
        if (job.kids.length) {
            if (this.leaving) for (const kid of this.leaving.kids) kid.remove();
            this.leaving = { kids: job.kids, time: 12 };
        }
        this.job = null;
        this.beacon.enabled = false;
        this.setHud('');
    }

    // ---------- WHERE TO GO ----------

    private showBeacon(job: Job) {
        const { x, z } = job.target;
        const d = Math.hypot(x - player.x, z - player.z);
        // (wider far away, so it can be seen from across the valley)
        const width = Math.max(2.5, d * 0.006);
        const height = 160;
        const y = this.ground.surfaceHeight(x, z);
        this.beacon.enabled = true;
        this.beacon.setPosition(x, y + height / 2 - 2, z);
        this.beacon.setLocalScale(width, height, width);
        const green = job.step === 'check';
        this.beaconMaterial.emissive.set(green ? 0.35 : 1, green ? 1 : 0.78, green ? 0.45 : 0.25);
        // (fainter when you're right there)
        this.beaconMaterial.opacity = Math.min(0.55, 0.15 + d / 200);
        this.beaconMaterial.update();
    }

    private objective(job: Job): string {
        const o = job.offer;
        switch (job.step) {
            case 'meet': return `Meet your class at the top of ${o.line!.shape.info.name || 'the piste'}`;
            case 'lead': return job.trailLength - job.classAt > TOO_FAR ? 'Too fast! Wait for your class' : 'Lead your class down the piste, slowly';
            case 'check': return `Ski ${o.line!.shape.info.name || 'the piste'}: checkpoint ${job.checks.filter(c => c.done).length + 1} of ${job.checks.length}`;
            case 'pickup': return `Pick up the delivery at ${o.from!.name}`;
            case 'deliver': return `Deliver to ${o.to!.name}`;
        }
    }

    private showHud(job: Job, racing: boolean) {
        if (racing) { this.setHud(''); return; }
        const { x, z } = job.target;
        const d = Math.hypot(x - player.x, z - player.z);
        const far = d >= 1000 ? `${(d / 1000).toFixed(1)} KM` : `${d > 100 ? Math.round(d / 10) * 10 : Math.round(d)} M`;
        let extra = '';
        if (job.offer.kind === 'school' && job.step === 'lead') extra = ` · ${'★'.repeat(job.stars)}${'☆'.repeat(3 - job.stars)}`;
        if (job.offer.kind === 'courier' && job.step === 'deliver') {
            const left = job.offer.par! - job.clock;
            extra = left > 0 ? ` · BONUS ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}` : ' · NO BONUS';
        }
        const warn = job.step === 'lead' && job.trailLength - job.classAt > TOO_FAR;
        this.setHud(`<div class="job-hud-title">${escape(job.offer.title)}${extra}</div>
            <div class="job-hud-objective${warn ? ' warn' : ''}">${escape(this.objective(job).toUpperCase())}</div>
            <div class="job-hud-distance"><span class="job-arrow">▲</span> ${far}</div>`);
        // the arrow: which way to go, seen from where you're facing
        // (heading 0 = +z; a positive angle is to your left)
        const angle = Math.atan2(x - player.x, z - player.z) - player.heading * Math.PI / 180;
        const arrow = this.hud.querySelector<HTMLSpanElement>('.job-arrow');
        if (arrow) arrow.style.transform = `rotate(${(-angle * 180 / Math.PI).toFixed(1)}deg)`;
    }

    private setHud(html: string) {
        if (html === this.shownHud) return;
        this.shownHud = html;
        this.hud.innerHTML = html;
        this.hud.classList.toggle('open', !!html);
    }

    // For the maps: where to go (null without a job)
    mapTarget(): { x: number; z: number } | null {
        return this.job ? this.job.target : null;
    }
}

function round5(chf: number): number {
    return Math.max(5, Math.round(chf / 5) * 5);
}

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}
