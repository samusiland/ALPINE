import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { player, placePlayer } from '../player';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { showTrick } from '../hud';
import { offerChallenge, challengeTarget, type Challenge as FriendChallenge } from '../challengeLink';
import { settings } from '../settings';
import { career, earn, registerChallenges, saveCareer } from '../career';
import { drawOnlyWhenSeen } from './drawDistance.ts';
import { chainSkill } from '../skillChain';
import { earnSpin } from '../rewardSpins';
import { dailyChallengeResult, dailySpotId, setDailySpots } from '../dailyChallenges';
import type { ResortGround, PisteShape } from './resortGround.ts';
import type { MapChallenge } from './resortMap.ts';

// --------------------------------------------------
// SPEED TRAPS AND JUMP ZONES
// Little challenges all over the real pistes, as in an open-world
// racing game: a SPEED TRAP (a pair of orange camera posts) on the
// fastest straight of each named piste measures your speed through it;
// a JUMP ZONE (blue flags) at a roll-over measures how far you fly from
// it, and so does each kicker in the snowpark. 1 to 3 stars each, and
// each new star pays. Your best at each is kept.
// The stars a trap asks for follow how steep its run-in is; a jump
// zone's are worked out by throwing a skier off it at three speeds.
// --------------------------------------------------

const SAMPLE = 10;                  // metres between the points looked at along a piste
const RUN_IN = 150;                 // metres of straight run-in before a speed trap
const TRAP_APART = 350;             // metres between two traps
const JUMP_APART = 250;             // metres between two jump zones (and from a trap)
const MAX_TRAPS = 32;
const MAX_JUMPS = 24;
const SHOW_FOR = 4.5;               // seconds the result card stays up
const STAR_CHF = [40, 80, 150];     // paid for each new star (1st, 2nd, 3rd)
const STAR_REP = [25, 50, 100];
const JUMP_SPEEDS = [13, 18, 23];   // m/s (47, 65, 83 km/h): the three stars of a roll-over

const ORANGE: RGB = [240, 110, 20];
const BLACK: RGB = [24, 24, 26];
const BLUE: RGB = [30, 80, 190];
const WHITE: RGB = [240, 240, 236];

interface Challenge {
    id: string;
    kind: 'speed' | 'jump';
    name: string;                   // the piste's (or the kicker's)
    x: number; z: number;           // the gate's middle / the lip
    dx: number; dz: number;         // the way you ski through it
    half: number;                   // half its width
    stars: [number, number, number];    // km/h, or metres
}

export interface KickerSpot { name: string; x: number; z: number; dx: number; dz: number; half: number; table: number }

export class Challenges {
    private readonly ground: ResortGround;
    readonly list: Challenge[] = [];
    private lastX = 0;
    private lastZ = 0;
    private wasAir = false;
    private takeoff: { c: Challenge; x: number; z: number } | null = null;
    private landed: { c: Challenge; metres: number; wait: number } | null = null;
    private readonly card: HTMLDivElement;
    private cardTimer = 0;
    private friend: FriendChallenge | null = null;     // a friend's result to beat (a challenge link)

    constructor(ground: ResortGround, kickers: KickerSpot[]) {
        const started = performance.now();
        this.ground = ground;
        this.findTraps();
        this.findJumps();
        kickers.forEach((k, i) => {
            const t = k.table;
            this.list.push({
                id: `kicker-${i}`, kind: 'jump', name: k.name, x: k.x, z: k.z, dx: k.dx, dz: k.dz, half: k.half,
                // (clear the table, fly well down the landing, then right to its end)
                stars: [Math.round(t + 2), Math.round(t * 1.5 + 3), Math.round(t * 2 + 4)]
            });
        });
        this.build();
        this.card = document.createElement('div');
        this.card.className = 'challenge-card';
        // (in the top-middle column under any message, so they never overlap; hud.ts)
        const column = document.querySelector('.top-centre');
        if (column) column.appendChild(this.card);
        else { const hud = document.querySelector('#hud') ?? document.body; hud.insertBefore(this.card, hud.firstChild); }
        registerChallenges(() => this.html());
        setDailySpots(this.list.map(c => ({ id: c.id, kind: c.kind, name: c.name, target: c.stars[1] })));
        const traps = this.list.filter(c => c.kind === 'speed').length;
        console.log(`ALPINE: ${traps} speed traps, ${this.list.length - traps} jump zones (${kickers.length} on kickers) in ${Math.round(performance.now() - started)} ms`);
    }

    // ---------- WHERE ----------

    // The named, groomed pistes, as points every SAMPLE metres downhill
    private pistes(): { shape: PisteShape; name: string; points: { x: number; z: number; y: number; half: number }[] }[] {
        const out = [];
        for (const shape of this.ground.shapes) {
            const piste = shape.piste;
            if (piste.area || !shape.groomed || shape.points.length < 2) continue;
            if (piste.difficulty === 'park' || piste.difficulty === 'sled' || piste.difficulty === 'freeride') continue;
            const name = piste.name || (piste.ref ? `Piste ${piste.ref}` : '');
            if (!name) continue;
            const points: { x: number; z: number; y: number; half: number }[] = [];
            for (let i = 1; i < shape.points.length; i++) {
                const [ax, az] = shape.points[i - 1], [bx, bz] = shape.points[i];
                const length = Math.hypot(bx - ax, bz - az);
                for (let d = i === 1 ? 0 : SAMPLE - ((shape.along[i - 1] ?? 0) % SAMPLE); d < length; d += SAMPLE) {
                    const x = ax + (bx - ax) * d / length, z = az + (bz - az) * d / length;
                    points.push({ x, z, y: this.ground.surfaceHeight(x, z), half: shape.halves[i] ?? shape.half });
                }
            }
            if (points.length < 20) continue;
            // (downhill)
            if (points[0].y < points[points.length - 1].y) points.reverse();
            out.push({ shape, name, points });
        }
        return out;
    }

    private farFromOthers(x: number, z: number, apart: number) {
        return this.list.every(c => Math.hypot(c.x - x, c.z - z) > apart);
    }

    // The steepest straight run-in on each piste: the trap at its end
    private findTraps() {
        const found: { score: number; c: Challenge }[] = [];
        const back = RUN_IN / SAMPLE;
        for (const { name, points, shape } of this.pistes()) {
            let best: { score: number; c: Challenge } | null = null;
            for (let i = back; i < points.length - 3; i++) {
                const a = points[i - back], p = points[i];
                const chord = Math.hypot(p.x - a.x, p.z - a.z);
                if (chord < RUN_IN * 0.9) continue;            // (it winds)
                const gradient = (a.y - p.y) / chord;
                if (gradient < 0.12 || gradient > 0.75) continue;
                // straight: no point of the run-in far off the line
                const ux = (p.x - a.x) / chord, uz = (p.z - a.z) / chord;
                let off = 0;
                for (let k = i - back; k <= i; k++) off = Math.max(off, Math.abs((points[k].x - a.x) * uz - (points[k].z - a.z) * ux));
                if (off > 7) continue;
                // (and it doesn't climb straight after: no trap on a hump)
                if (points[i + 2].y > p.y + 0.5) continue;
                const score = gradient - off * 0.01;
                if (!best || score > best.score) {
                    const s1 = Math.round((35 + 70 * gradient) / 5) * 5;
                    best = { score, c: {
                        id: `trap-${shape.piste.id}`, kind: 'speed', name, x: p.x, z: p.z, dx: ux, dz: uz,
                        half: Math.min(18, Math.max(8, p.half)),
                        stars: [s1, Math.round(s1 * 1.3 / 5) * 5, Math.min(135, Math.round(s1 * 1.6 / 5) * 5)]
                    } };
                }
            }
            if (best) found.push(best);
        }
        found.sort((a, b) => b.score - a.score);
        for (const { c } of found) {
            if (this.list.length >= MAX_TRAPS) break;
            if (this.farFromOthers(c.x, c.z, TRAP_APART)) this.list.push(c);
        }
    }

    // The sharpest roll-over on each piste (where it steepens suddenly)
    private findJumps() {
        const found: { score: number; c: Challenge }[] = [];
        for (const { name, points, shape } of this.pistes()) {
            // (the sharpest few first: only those are thrown off, it's slow)
            const candidates: { i: number; bend: number; before: number; dx: number; dz: number }[] = [];
            for (let i = 4; i < points.length - 3; i++) {
                const a = points[i - 3], p = points[i], b = points[i + 2];
                const before = (a.y - p.y) / (Math.hypot(p.x - a.x, p.z - a.z) || 1);
                const after = (p.y - b.y) / (Math.hypot(b.x - p.x, b.z - p.z) || 1);
                const bend = after - before;
                if (before < 0.04 || bend < 0.13 || after > 1.2) continue;
                // straight through it
                const ux = (b.x - a.x), uz = (b.z - a.z), l = Math.hypot(ux, uz) || 1;
                const turn = Math.abs(((p.x - a.x) * uz - (p.z - a.z) * ux) / l);
                if (turn > 6) continue;
                candidates.push({ i, bend, before, dx: ux / l, dz: uz / l });
            }
            candidates.sort((p, q) => q.bend - p.bend);
            let best: { score: number; c: Challenge } | null = null;
            for (const { i, bend, before, dx, dz } of candidates.slice(0, 4)) {
                const p = points[i];
                const reach = JUMP_SPEEDS.map(v => this.flight(p.x, p.z, p.y, dx, dz, before, v));
                if (reach[1] < 6) continue;         // (hardly a jump at all)
                best = { score: bend, c: {
                    id: `jump-${shape.piste.id}`, kind: 'jump', name, x: p.x, z: p.z, dx, dz,
                    half: Math.min(15, Math.max(7, p.half)),
                    stars: reach.map(r => Math.max(5, Math.round(r))) as [number, number, number]
                } };
                break;
            }
            if (best) found.push(best);
        }
        found.sort((a, b) => b.score - a.score);
        let jumps = 0;
        for (const { c } of found) {
            if (jumps >= MAX_JUMPS) break;
            if (this.farFromOthers(c.x, c.z, JUMP_APART)) { this.list.push(c); jumps++; }
        }
    }

    // How far a skier flies off here at `speed` (m/s), leaving along the
    // slope before the roll-over (`gradient` down)
    private flight(x: number, z: number, y: number, dx: number, dz: number, gradient: number, speed: number): number {
        const angle = Math.atan(gradient);
        let vh = speed * Math.cos(angle), vy = -speed * Math.sin(angle);
        let px = x, pz = z, py = y + 0.05;
        const dt = 0.02;
        for (let t = 0; t < 6; t += dt) {
            px += dx * vh * dt; pz += dz * vh * dt; py += vy * dt;
            vy -= 9.81 * dt;
            vh *= 1 - 0.004;                // (a little air drag)
            if (py <= this.ground.surfaceHeight(px, pz)) return Math.hypot(px - x, pz - z);
        }
        return Math.hypot(px - x, pz - z);
    }

    // ---------- WHAT YOU SEE ----------

    // (each one its own mesh, drawn only within 900 m: as one mesh for the
    // whole map, all their posts and markers were drawn from everywhere)
    private build() {
        const g = this.ground;
        for (const c of this.list) {
            const m = new MeshBuilder();
            const sx = -c.dz, sz = c.dx;             // (across)
            for (const side of [-1, 1]) {
                const x = c.x + sx * side * (c.half + 1), z = c.z + sz * side * (c.half + 1);
                const y = g.surfaceHeight(x, z);
                if (c.kind === 'speed') {
                    // striped orange and black posts, the camera box on top
                    for (let k = 0; k < 8; k++) m.addRoundedBox([x, y + 0.25 + k * 0.5, z], [0.22, 0.5, 0.22], 0.1, k % 2 ? BLACK : ORANGE);
                    m.addRoundedBox([x, y + 4.15, z], [0.4, 0.34, 0.56], 0.2, [60, 62, 66]);
                    m.addRoundedBox([x - c.dx * 0.3, y + 4.15, z - c.dz * 0.3], [0.16, 0.16, 0.16], 0.4, [20, 30, 50]);
                    // a banner hanging from the post, the way into the trap
                    m.addRoundedBox([x - sx * side * 0.8, y + 3.2, z - sz * side * 0.5], [Math.abs(sx) * 1.6 + 0.05, 0.9, Math.abs(sz) * 1.6 + 0.05], 0.1, ORANGE);
                } else {
                    // tall blue and white flag poles
                    m.addBeam([x, y, z], [x, y + 4, z], 0.04, WHITE, 6);
                    const flag = new MeshBuilder();
                    for (let k = 0; k < 3; k++) flag.addRoundedBox([0, 3.6 - k * 0.45, 0.45], [0.03, 0.45, 0.9], 0.05, k % 2 ? WHITE : BLUE);
                    const mat = new pc.Mat4().setTRS(new pc.Vec3(x, y, z), new pc.Quat().setFromEulerAngles(0, Math.atan2(-c.dx, -c.dz) * 180 / Math.PI, 0), pc.Vec3.ONE);
                    m.append(flag, mat);
                }
            }
            // a line of little markers across the snow: where it counts
            for (let a = -c.half; a <= c.half; a += 1.5) {
                const x = c.x + sx * a, z = c.z + sz * a;
                m.addRoundedBox([x, g.surfaceHeight(x, z) + 0.02, z], [0.5, 0.04, 0.12], 0.3, c.kind === 'speed' ? ORANGE : BLUE);
            }
            if (!m.vertexCount) continue;
            const e = new pc.Entity('Speed traps and jump zones');
            e.addComponent('render', {
                meshInstances: [new pc.MeshInstance(m.toMesh(app.graphicsDevice), vertexColorMaterial)],
                castShadows: true, receiveShadows: true
            });
            app.root.addChild(e);
            drawOnlyWhenSeen(e, 900);
        }
    }

    // ---------- EVERY FRAME ----------

    update(dt: number, racing: boolean) {
        const x = player.x, z = player.z;
        const free = !player.riding && !player.onFoot && !player.gliding && !player.wingsuit && player.crashTimer <= 0 && !racing;
        if (free && dt > 0) {
            for (const c of this.list) {
                if (c.kind !== 'speed') continue;
                if (Math.abs(x - c.x) > 40 || Math.abs(z - c.z) > 40) continue;
                // crossed its line, going down through it?
                const before = (this.lastX - c.x) * c.dx + (this.lastZ - c.z) * c.dz;
                const after = (x - c.x) * c.dx + (z - c.z) * c.dz;
                if (before < 0 && after >= 0 && after - before < 6) {
                    const t = -before / (after - before);
                    const across = ((this.lastX + (x - this.lastX) * t - c.x) * -c.dz + (this.lastZ + (z - this.lastZ) * t - c.z) * c.dx);
                    if (Math.abs(across) <= c.half + 1) this.result(c, player.speed * 3.6);
                }
            }
        }
        // jumps: taking off near a zone's lip, then landing
        const air = player.airborne;
        if (air && !this.wasAir && free) {
            this.takeoff = null;
            for (const c of this.list) {
                if (c.kind !== 'jump') continue;
                const along = (x - c.x) * c.dx + (z - c.z) * c.dz;
                const across = (x - c.x) * -c.dz + (z - c.z) * c.dx;
                if (along > -6 && along < 5 && Math.abs(across) < c.half + 3) { this.takeoff = { c, x, z }; break; }
            }
        }
        if (!air && this.wasAir && this.takeoff) {
            const metres = Math.hypot(x - this.takeoff.x, z - this.takeoff.z);
            this.landed = { c: this.takeoff.c, metres, wait: 0.5 };
            this.takeoff = null;
        }
        if (player.riding || player.gliding || player.wingsuit) this.takeoff = null;
        // (a moment after landing: did you ski away from it?)
        if (this.landed) {
            this.landed.wait -= dt;
            if (player.crashTimer > 0) {
                this.show(this.landed.c, 'CRASHED', 0, '');
                this.landed = null;
            } else if (this.landed.wait <= 0) {
                this.result(this.landed.c, this.landed.metres);
                this.landed = null;
            }
        }
        this.wasAir = air;
        this.lastX = x;
        this.lastZ = z;
        if (this.cardTimer > 0) {
            this.cardTimer -= dt;
            if (this.cardTimer <= 0) this.card.classList.remove('shown');
        }
    }

    // ---------- RESULTS ----------

    private result(c: Challenge, value: number) {
        const bests = saved(c.kind);
        const old = bests[c.id] ?? 0;
        const stars = starsFor(c, value), had = starsFor(c, old);
        if (value > old) { bests[c.id] = Math.round(value * 10) / 10; saveCareer(); }
        const unit = c.kind === 'speed' ? 'KM/H' : 'M';
        const best = Math.max(old, value);
        const next = stars < 3 ? `NEXT ★ ${c.stars[stars]} ${unit}` : 'ALL THREE STARS';
        // (a friend's challenge here: did you beat them?)
        const f = this.friend?.id === c.id ? this.friend : null;
        const versus = f ? `${value > f.score ? `YOU BEAT ${f.name.toUpperCase()}` : `${f.name.toUpperCase()}: ${challengeTarget(f, String)}`} · ` : '';
        this.show(c, `${Math.round(value)} ${unit}`, stars, `${versus}${value > old && old > 0 ? 'NEW BEST · ' : old > 0 ? `BEST ${Math.round(best)} ${unit} · ` : ''}${next}`);
        offerChallenge({ kind: c.kind === 'speed' ? 'trap' : 'jump', id: c.id, name: '', score: value, ghost: null }, 9);
        dailyChallengeResult(c.id, value);
        chainSkill(c.kind === 'speed' ? 'SPEED TRAP' : 'JUMP ZONE', (c.kind === 'speed' ? value * 3 : value * 15) + stars * 100);
        if (stars > had) {
            let chf = 0, rep = 0;
            for (let k = had; k < stars; k++) { chf += STAR_CHF[k]; rep += STAR_REP[k]; }
            earn(chf, rep, `${c.kind === 'speed' ? 'SPEED TRAP' : 'JUMP ZONE'} ${'★'.repeat(stars)}`);
            if (stars === 3) earnSpin('THREE STARS');
        }
    }

    private show(c: Challenge, value: string, stars: number, detail: string) {
        const title = c.kind === 'speed' ? 'SPEED TRAP' : 'JUMP ZONE';
        const row = [0, 1, 2].map(k => `<span class="${k < stars ? 'on' : ''}">★</span>`).join('');
        this.card.className = `challenge-card ${c.kind}`;
        this.card.innerHTML = `<div class="challenge-title">${title} · ${c.name.toUpperCase()}</div>
            <div class="challenge-value">${value}</div>
            <div class="challenge-stars">${row}</div>
            <div class="challenge-detail"></div>`;
        // (as text: it can hold a friend's name from a challenge link)
        this.card.querySelector('.challenge-detail')!.textContent = detail;
        void this.card.offsetWidth;
        this.card.classList.add('shown');
        this.cardTimer = SHOW_FOR;
    }

    // A challenge link: placed on the run-in, facing the trap or the jump
    acceptChallenge(f: FriendChallenge): boolean {
        const c = this.list.find(c => c.id === f.id && (c.kind === 'speed' ? f.kind === 'trap' : f.kind === 'jump'));
        if (!c) return false;
        this.friend = f;
        const back = c.kind === 'speed' ? RUN_IN * 0.8 : 60;
        const length = Math.hypot(c.dx, c.dz) || 1;
        const dx = c.dx / length, dz = c.dz / length;
        placePlayer(c.x - dx * back, c.z - dz * back, Math.atan2(dx, dz) * 180 / Math.PI);
        resetSkiTracks();
        snapCamera();
        showTrick(`BEAT ${f.name.toUpperCase()}: ${challengeTarget(f, String)} · ${c.kind === 'speed' ? 'SPEED TRAP' : 'JUMP ZONE'} AHEAD`, 8);
        return true;
    }

    // For the piste map
    mapList(): MapChallenge[] {
        const daily = dailySpotId();
        return this.list.map(c => {
            const best = saved(c.kind)[c.id] ?? 0;
            return { kind: c.kind, name: c.name, x: c.x, z: c.z, dx: c.dx, dz: c.dz, park: c.id.startsWith('kicker'),
                stars: starsFor(c, best), need: c.stars, best, daily: c.id === daily };
        });
    }

    // The career page's section
    private html(): string {
        const part = (kind: 'speed' | 'jump') => {
            const list = this.list.filter(c => c.kind === kind);
            const bests = saved(kind);
            const stars = list.reduce((n, c) => n + starsFor(c, bests[c.id] ?? 0), 0);
            const done = list.filter(c => bests[c.id]).length;
            return { count: list.length, stars, done };
        };
        const s = part('speed'), j = part('jump');
        if (!s.count && !j.count) return '';
        const row = (label: string, value: string) => `<div class="menu-row"><div class="menu-label">${label}</div><div class="career-value">${value}</div></div>`;
        return `<div class="menu-section">
            <div class="menu-heading">SPEED TRAPS & JUMP ZONES</div>
            ${row('Speed traps', `${s.done} of ${s.count} · ★ ${s.stars} / ${s.count * 3}`)}
            ${row('Jump zones', `${j.done} of ${j.count} · ★ ${j.stars} / ${j.count * 3}`)}
            <div class="career-help">Orange camera posts on the fastest straights measure your speed; blue flags at roll-overs and the park's kickers measure how far you fly. Every new star pays.</div>
        </div>`;
    }
}

function saved(kind: 'speed' | 'jump'): Record<string, number> {
    const all = career.challenges ??= { speed: {}, jump: {} };
    return all[kind];
}

function starsFor(c: Challenge, value: number): number {
    // (if the menu limits your top speed, a trap asks no more than you can do)
    const cap = c.kind === 'speed' ? settings.maxSpeedKmh : Infinity;
    let n = 0;
    c.stars.forEach((need, k) => { if (value >= Math.min(need, cap * [0.6, 0.8, 0.95][k])) n = k + 1; });
    return n;
}
