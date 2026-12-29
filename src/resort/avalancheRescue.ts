import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder } from '../meshBuilder';
import { player } from '../player';
import type { PlayerInput } from '../input';
import { isMenuOpen } from '../menu';
import { showTrick } from '../hud';
import { earn, career, saveCareer } from '../career';
import { avalancheDanger, hasKit } from '../avalanche';
import { soundSystem, soundOutput } from '../audio';
import { throwSnow } from '../effects/snowSpray';
import { takeShovel, moveShovel, bladeAt, SCOOP, THROW_AT } from './shovel.ts';
import { applyMountainLight } from './terrainMaterial.ts';
import { ADULT_OUTFITS, dressOf, OUTFITS } from './resortSkiers.ts';
import { RescueScene, type Found } from './rescueScene.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { ResortAvalanche } from './resortAvalanche.ts';

// --------------------------------------------------
// AVALANCHE RESCUE (companion rescue, as it's really done)
// High up off the pistes on a day with avalanche danger, you may see a
// slope break away and take a skier with it. Get there fast: in the
// first 15 minutes nearly everyone buried survives, then the chances
// fall quickly. (Here the minutes are shortened, like the game's clock.)
//   1. SIGNAL SEARCH: ski across the debris until your transceiver
//      picks up their signal (about 60 m)
//   2. COARSE SEARCH: follow the arrow and the distance; the beeps
//      quicken as you close in
//   3. FINE SEARCH: closer than 3 m, stop, skis off (F), and probe (P)
//      where the distance is smallest until you hit them
//   4. DIG: hold SPACE to shovel down to them
//   5. a short film of the rescue (rescueScene.ts)
// No transceiver? You can't search: raise the alarm (ENTER) and Air
// Zermatt's helicopter does it. (The kit is sold in the ski shops.)
// The ski patrol's call-outs (job board, resortJobs.ts) start one too:
// then you search with the patrol's own kit and the job pays.
// --------------------------------------------------

const CHECK_EVERY = 20;             // seconds between chances of one happening
// the chance each check, by danger level (1..5)
const CHANCE = [0, 0, 0.03, 0.08, 0.14, 0.2];
const MIN_HEIGHT = 2100;            // metres: lower down there's little steep powder
const SPOT_NEAR = 160, SPOT_FAR = 450;      // metres away from you it happens
const SIGNAL_RANGE = 60;            // metres: a transceiver's reach
const FINE = 3;                     // metres: the fine search
const PROBE_HIT = 0.9;              // metres: the probe finds them this close
const DIG_RATE = 0.09;              // metres of snow dug a second (holding SPACE)
const STAND = 1.0;                  // metres from the middle of the pit you stand to dig
const GOOD = 150, COLD = 300;       // seconds buried: well / hypothermic / critical
const GIVE_UP = 900;                // seconds: then Air Zermatt finishes it
const TOO_FAR = 1500;               // metres away: you've left, the helicopter takes over

type Phase = 'idle' | 'sliding' | 'search' | 'dig' | 'coming' | 'scene' | 'done';

const ARROWS = ['↑', '↖', '←', '↙', '↓', '↘', '→', '↗'];
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export class AvalancheRescue {
    private readonly ground: ResortGround;
    private readonly avalanche: ResortAvalanche;
    private readonly material: pc.StandardMaterial;
    private readonly hint: HTMLDivElement;
    private shown = '';
    private phase: Phase = 'idle';
    private check = CHECK_EVERY;
    private where = { x: 0, z: 0 };                 // where it went (for the map, before it stops)
    private victim = { x: 0, z: 0, depth: 1 };
    private buried = 0;                             // seconds they've been under
    private dug = 0;                                // metres dug
    private beep = 0;
    private doneTime = 0;
    private called = false;                         // no kit: the alarm raised
    private patrol = false;                         // a ski patrol call-out (the patrol's kit; the job pays)
    private reached = false;                        // (on a call-out: you've been to it)
    // how a call-out ended: well / cold / critical (found), handed (to Air Zermatt)
    outcome: 'well' | 'cold' | 'critical' | 'handed' | null = null;
    private keys = { enter: false, probe: false, cancel: false };
    private readonly props: pc.Entity[] = [];       // the ski sticking out, the probe, the pit, them
    private scoop = 0;                              // how far through a scoop of the shovel (0..1)
    private shovelOut = false;
    // your one probe: pushed in, and (a miss) pulled out again and taken
    // along to the next try; a strike stays in, marking them, till they're out
    private probeStick: pc.Entity | null = null;
    private probeOut = 0;                           // seconds till you pull a miss out
    private readonly film: RescueScene;
    private coming = 0;                             // seconds till Air Zermatt is there (you raised the alarm)

    constructor(ground: ResortGround, avalanche: ResortAvalanche, macro: MacroMaps) {
        this.ground = ground;
        this.avalanche = avalanche;
        this.material = new pc.StandardMaterial();
        this.material.diffuseVertexColor = true;
        this.material.useMetalness = true;
        this.material.metalness = 0;
        this.material.gloss = 0.3;
        applyMountainLight(this.material, macro);
        this.material.update();

        this.film = new RescueScene(ground, macro);
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint rescue-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.repeat || isMenuOpen()) return;
            const k = event.key.toLowerCase();
            if (k === 'enter') this.keys.enter = true;
            else if (k === 'p') this.keys.probe = true;
            else if (k === 'x') this.keys.cancel = true;
        });
    }

    // (its read-out is on the screen: other hints wait)
    get guiding(): boolean {
        return this.phase === 'sliding' || this.phase === 'search' || this.phase === 'dig' || this.phase === 'coming' || this.phase === 'scene';
    }

    get active(): boolean {
        return this.phase !== 'idle';
    }

    // For the map: where to go
    mapTarget(): { x: number; z: number } | null {
        if (this.phase === 'sliding') return this.where;
        if (this.phase === 'search' || this.phase === 'dig') return this.debrisMiddle ?? this.where;
        return null;
    }
    private debrisMiddle: { x: number; z: number } | null = null;

    // Before the player moves: digging holds you in place (SPACE digs, it doesn't jump)
    beforePlayer(input: PlayerInput) {
        player.digging = false;
        if (this.film.active) {
            // (you're watching: your keys wait)
            input.jump = input.accelerate = input.brake = input.left = input.right = false;
            return;
        }
        const d = Math.hypot(player.x - this.victim.x, player.z - this.victim.z);
        if (this.phase !== 'dig' || !player.onFoot || d > 2.5) { this.putShovelAway(); return; }
        if (input.jump) {
            player.digging = true;
            input.accelerate = false; input.brake = false; input.left = false; input.right = false;
        } else if (input.accelerate || input.brake) this.putShovelAway();
        input.jump = false;
    }

    update(dt: number, racing: boolean) {
        if (this.probeOut > 0) {
            this.probeOut -= dt;
            if (this.probeOut <= 0 && this.probeStick) this.probeStick.enabled = false;
        }
        const keys = this.keys;
        this.keys = { enter: false, probe: false, cancel: false };
        if (dt <= 0) return;
        switch (this.phase) {
            case 'idle': this.watch(dt, racing); break;
            case 'sliding': this.sliding(keys); break;
            case 'search': this.search(dt, keys); break;
            case 'dig': this.digging(dt, keys); break;
            case 'coming': this.onItsWay(dt); break;
            case 'scene':
                this.setHint('');
                if (keys.enter || keys.cancel) this.film.skip();
                this.film.update(dt);
                break;
            case 'done':
                this.doneTime += dt;
                if (this.doneTime > 25 || Math.hypot(player.x - this.victim.x, player.z - this.victim.z) > 250) this.reset();
                else this.setHint('');
                break;
        }
    }

    // ---------- IT HAPPENS ----------

    private watch(dt: number, racing: boolean) {
        this.setHint('');
        this.check -= dt;
        if (this.check > 0) return;
        this.check = CHECK_EVERY;
        if (racing || player.riding || player.climbing || player.gliding || player.wingsuit || player.y < MIN_HEIGHT) return;
        if (Math.random() >= CHANCE[avalancheDanger()]) return;
        this.start();
    }

    // Set one off on a steep slope some way from you (also for testing)
    start(): boolean {
        for (let attempt = 0; attempt < 80; attempt++) {
            const a = Math.random() * Math.PI * 2, d = SPOT_NEAR + Math.random() * (SPOT_FAR - SPOT_NEAR);
            const x = player.x + Math.sin(a) * d, z = player.z + Math.cos(a) * d;
            // (above you or level: you'd see it come down)
            if (this.ground.surfaceHeight(x, z) < player.y - 40) continue;
            if (!this.avalanche.canSlide(x, z)) continue;
            this.where = { x, z };
            this.debrisMiddle = null;
            this.avalanche.trigger(x, z, 'AVALANCHE OVER THERE! A SKIER WAS CAUGHT IN IT!');
            this.phase = 'sliding';
            this.called = false;
            return true;
        }
        return false;
    }

    // The ski patrol is called out: a slide has come down at (x, z)
    // with a skier in it
    callOut(x: number, z: number): boolean {
        if (this.phase !== 'idle' || !this.avalanche.slopeCanBreak(x, z)) return false;
        this.where = { x, z };
        this.debrisMiddle = null;
        this.avalanche.trigger(x, z, 'SKI PATROL CALL-OUT · AVALANCHE · A SKIER IS BURIED');
        this.phase = 'sliding';
        this.called = false;
        this.patrol = true;
        this.reached = false;
        this.outcome = null;
        return true;
    }

    private sliding(keys: { enter: boolean; cancel: boolean }) {
        const state = this.avalanche.slideState();
        if (!state) { this.reset(); return; }
        if (this.noKit(keys)) return;
        this.setHint(`AVALANCHE ${this.away(this.where)} · A SKIER IS BURIED\nGET THERE FAST · TRANSCEIVER ON SEARCH`);
        if (state.running) return;
        // it has stopped
        const { path, n, back } = this.settle(state.paths);
        this.buried = 0;
        this.dug = 0;
        this.phase = 'search';
        // sometimes something of theirs shows on the surface: a ski
        if (Math.random() < 0.45) {
            const p = (n - 1 - back - 2) * 2;
            const cx = path[Math.max(0, p)], cz = path[Math.max(0, p) + 1];
            this.addSki(cx + (Math.random() - 0.5) * 4, cz + (Math.random() - 0.5) * 4);
        }
        showTrick(hasKit() ? 'IT HAS STOPPED · SEARCH THE DEBRIS!' : 'IT HAS STOPPED', 3);
    }

    // They're under the debris, near the front of one of the middle
    // streams (where the snow piles up deepest)
    private settle(paths: number[][]) {
        const middle = paths.slice(Math.floor(paths.length / 3), Math.ceil(paths.length * 2 / 3));
        // (a few places, until one is properly deep; or else the deepest)
        const deep = (x: number, z: number) => this.ground.extraHeight?.(x, z) ?? 0;
        let path = paths[0], n = path.length / 2, back = 0, deepest = -1;
        for (let k = 0; k < 40 && deepest < 1; k++) {
            const p = middle[Math.floor(Math.random() * middle.length)] ?? paths[0], count = p.length / 2;
            const from = Math.min(count - 1, 2 + Math.floor(Math.random() * 5));      // (3 m between points)
            const here = deep(p[(count - 1 - from) * 2], p[(count - 1 - from) * 2 + 1]);
            if (here > deepest) { deepest = here; path = p; n = count; back = from; }
        }
        const vx = path[(n - 1 - back) * 2], vz = path[(n - 1 - back) * 2 + 1];
        this.victim = { x: vx + (Math.random() - 0.5) * 3, z: vz + (Math.random() - 0.5) * 3, depth: 0.7 + Math.random() * 0.9 };
        let sx = 0, sz = 0;
        for (const p of paths) { sx += p[p.length - 2]; sz += p[p.length - 1]; }
        this.debrisMiddle = { x: sx / paths.length, z: sz / paths.length };
        return { path, n, back };
    }

    // Without a transceiver: all you can do is raise the alarm
    private noKit(keys: { enter: boolean; cancel: boolean }): boolean {
        if (hasKit() || this.patrol) return false;
        if (keys.enter && !this.called) {
            this.called = true;
            earn(0, 25, 'YOU RAISED THE ALARM');
            showTrick('AIR ZERMATT IS ON ITS WAY · THEIR HELICOPTER WILL SEARCH', 4);
            this.phase = 'coming';
            this.coming = 5;
            return true;
        }
        if (keys.cancel) { this.reset(); return true; }
        this.setHint(`AVALANCHE ${this.away(this.where)} · A SKIER IS BURIED\nYOU HAVE NO TRANSCEIVER TO SEARCH WITH · ENTER: CALL AIR ZERMATT (144)`);
        return true;
    }

    // The alarm raised: once it has all come to rest, you see them found
    private onItsWay(dt: number) {
        const state = this.avalanche.slideState();
        this.setHint('AIR ZERMATT IS ON ITS WAY');
        if (state?.running) return;
        this.coming -= dt;
        if (this.coming > 0) return;
        if (state && !this.debrisMiddle) this.settle(state.paths);
        const at = this.debrisMiddle ? this.victim : null;
        // (not while you're busy with something else, or already gone)
        const busy = player.riding || player.climbing || player.gliding || player.wingsuit || player.inHeli || player.crashTimer > 0 || player.airborne;
        if (!state || !at || busy || Math.hypot(player.x - at.x, player.z - at.z) > 700) { this.finishUp(); return; }
        this.show('alarm', at, 'AIR ZERMATT FOUND THEM', 'ALIVE, THANKS TO YOUR CALL · FLOWN TO HOSPITAL IN VISP', () => this.finishUp());
    }

    // The film of it, and then what comes of it
    private show(how: Found, pit: { x: number; z: number }, title: string, line: string, onDone: () => void) {
        this.phase = 'scene';
        this.setHint('');
        this.putShovelAway();
        if (this.probeStick) this.probeStick.enabled = false;       // (pulled out and packed away)
        this.film.start({ pit, you: { x: player.x, z: player.z }, how, who: dressOf(OUTFITS[Math.floor(Math.random() * ADULT_OUTFITS)].look), title, line, onDone });
    }

    // ---------- THE SEARCH ----------

    private search(dt: number, keys: { enter: boolean; probe: boolean; cancel: boolean }) {
        if (this.noKit(keys)) return;
        this.buried += dt;
        const d = Math.hypot(player.x - this.victim.x, player.z - this.victim.z);
        if (d < 200) this.reached = true;
        // (on a call-out you may start a long way off: only leaving counts)
        const left = d > TOO_FAR && (!this.patrol || this.reached);
        if (keys.cancel || left || this.buried > GIVE_UP) {
            showTrick('AIR ZERMATT TAKES OVER THE SEARCH', 3);
            this.finishUp();
            return;
        }
        const clock = this.clockText();
        if (d > SIGNAL_RANGE) {
            const debris = this.debrisMiddle ?? this.where;
            const onIt = Math.hypot(player.x - debris.x, player.z - debris.z) < 90;
            this.setHint(onIt
                ? `TRANSCEIVER: NO SIGNAL · ${clock}\nSIGNAL SEARCH: SKI ACROSS THE DEBRIS IN STRIPS`
                : `BURIED SKIER · DEBRIS ${this.away(debris)} · ${clock}\nTRANSCEIVER: NO SIGNAL YET`);
            return;
        }
        this.transceiverBeep(dt, d);
        const arrow = this.arrowTo(this.victim);
        if (d > FINE) {
            this.setHint(`${arrow}  ${d.toFixed(1)} M  ${arrow}\nFOLLOW THE ARROW · ${clock}`);
            return;
        }
        // fine search: down on your knees, probe
        if (!player.onFoot) {
            this.setHint(`${d.toFixed(1)} M · FINE SEARCH · ${clock}\nSTOP AND TAKE YOUR SKIS OFF (F)`);
            return;
        }
        this.setHint(`${d.toFixed(1)} M · FINE SEARCH · ${clock}\nWALK TO WHERE THE DISTANCE IS SMALLEST · P: PROBE`);
        if (keys.probe) this.probe(d);
    }

    private probe(d: number) {
        if (this.probeOut > 0) return;                  // (still pulling the last one out)
        this.addProbe(player.x + Math.sin(player.heading * Math.PI / 180) * 0.6, player.z + Math.cos(player.heading * Math.PI / 180) * 0.6);
        if (d > PROBE_HIT) {
            this.probeOut = 1.2;
            showTrick('THE PROBE GOES DOWN · NOTHING · TRY CLOSER', 1.6);
            return;
        }
        showTrick(`PROBE STRIKE! ${this.victim.depth.toFixed(1)} M DOWN · HOLD SPACE TO DIG`, 3);
        this.phase = 'dig';
    }

    // ---------- DIGGING ----------

    private digging(dt: number, keys: { cancel: boolean }) {
        this.buried += dt;
        const d = Math.hypot(player.x - this.victim.x, player.z - this.victim.z);
        if (keys.cancel || d > TOO_FAR || this.buried > GIVE_UP) {
            showTrick('AIR ZERMATT TAKES OVER', 3);
            this.finishUp();
            return;
        }
        if (player.digging) {
            this.dug += DIG_RATE * dt;
            player.heading = Math.atan2(this.victim.x - player.x, this.victim.z - player.z) * 180 / Math.PI;
            // (up to the edge of the pit)
            const step = Math.max(-dt * 1.2, Math.min(dt * 1.2, d - STAND));
            player.x += (this.victim.x - player.x) / (d || 1) * step;
            player.z += (this.victim.z - player.z) / (d || 1) * step;
            if (!this.shovelOut) { this.shovelOut = true; takeShovel(true); this.scoop = 0; this.drawPit(); }
        }
        if (this.shovelOut) this.shovelling(dt);
        const left = Math.max(0, this.victim.depth - this.dug);
        const bar = Math.round(Math.min(1, this.dug / this.victim.depth) * 12);
        this.setHint(d > 2.5
            ? `${d.toFixed(1)} M · GO BACK TO YOUR PROBE · ${this.clockText()}`
            : `DIG! ${'■'.repeat(bar)}${'□'.repeat(12 - bar)} ${left.toFixed(1)} M TO GO · ${this.clockText()}\nHOLD SPACE TO SHOVEL`);
        if (this.dug >= this.victim.depth) this.freed();
    }

    // One scoop after another while you dig (stopping, you finish the one you're at)
    private shovelling(dt: number) {
        const was = this.scoop;
        if (player.digging || was > 0) this.scoop += dt / SCOOP;
        if (was < 0.26 && this.scoop >= 0.26) this.shovelSound(true);
        if (was < THROW_AT && this.scoop >= THROW_AT) {
            this.shovelSound(false);
            this.drawPit();
            const p = bladeAt(new pc.Vec3()), h = player.heading * Math.PI / 180;
            const lx = Math.cos(h), lz = -Math.sin(h);
            throwSnow(p.x, p.y, p.z, lx * 2.6 + Math.sin(h) * 0.5, 1.5, lz * 2.6 + Math.cos(h) * 0.5, 14);
        }
        if (this.scoop >= 1) this.scoop = player.digging ? this.scoop - 1 : 0;
        moveShovel(this.scoop);
    }

    private putShovelAway() {
        if (!this.shovelOut) return;
        this.shovelOut = false;
        takeShovel(false);
    }

    private freed() {
        const how: Found = this.buried < GOOD ? 'well' : this.buried < COLD ? 'cold' : 'critical';
        const t = Math.floor(this.buried), under = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
        this.show(how, this.victim, `OUT AFTER ${under} MINUTES UNDER THE SNOW`,
            how === 'well' ? 'COLD AND SHAKEN, BUT WELL · AIR ZERMATT FLIES THEM DOWN'
                : how === 'cold' ? 'ALIVE, BUT VERY COLD · AIR ZERMATT FLIES THEM TO HOSPITAL IN VISP'
                : 'UNCONSCIOUS · AIR ZERMATT\'S DOCTOR TAKES OVER', () => this.saved(how));
    }

    private saved(how: Found) {
        // (on a call-out the job pays: see resortJobs.ts)
        if (this.patrol) this.outcome = how === 'well' ? 'well' : how === 'cold' ? 'cold' : 'critical';
        else if (how === 'well') earn(400, 350, 'BURIED SKIER FOUND ALIVE AND WELL');
        else if (how === 'cold') earn(200, 220, 'BURIED SKIER FOUND ALIVE');
        else earn(0, 120, 'BURIED SKIER DUG OUT');
        if (!this.patrol) showTrick(how === 'critical' ? 'YOU DID ALL YOU COULD' : 'YOU SAVED A LIFE TODAY', 4);
        career.rescues = (career.rescues ?? 0) + 1;
        saveCareer();
        this.phase = 'done';
        this.doneTime = 0;
    }

    private finishUp() {
        if (this.patrol && !this.outcome) this.outcome = 'handed';
        this.phase = 'done';
        this.doneTime = 20;
        this.setHint('');
        this.putShovelAway();
    }

    private reset() {
        for (const e of this.props) e.destroy();
        this.props.length = 0;
        this.film.stop();
        this.putShovelAway();
        this.probeStick = null;
        this.probeOut = 0;
        this.phase = 'idle';
        this.patrol = false;
        this.check = CHECK_EVERY * 3;           // (not another one straight away)
        this.setHint('');
    }

    // ---------- HELPERS ----------

    private clockText(): string {
        const t = Math.floor(this.buried);
        return `BURIED ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    }

    private away(p: { x: number; z: number }): string {
        const dx = p.x - player.x, dz = p.z - player.z;
        const d = Math.hypot(dx, dz);
        const bearing = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
        return `${d >= 1000 ? `${(d / 1000).toFixed(1)} KM` : `${Math.round(d / 10) * 10} M`} ${COMPASS[Math.round(bearing / 45) % 8]}`;
    }

    // the transceiver's arrow: which way to go, from where you face
    private arrowTo(p: { x: number; z: number }): string {
        const want = Math.atan2(p.x - player.x, p.z - player.z) * 180 / Math.PI;
        const rel = ((want - player.heading) % 360 + 540) % 360 - 180;      // (+ = to your left)
        return ARROWS[((Math.round(rel / 45) % 8) + 8) % 8];
    }

    private setHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
        this.hint.classList.toggle('low', this.phase === 'dig');         // (so you see yourself dig)
    }

    // ---------- SOUNDS ----------

    // the transceiver's beep: quicker and higher-pitched as you close in
    private transceiverBeep(dt: number, d: number) {
        this.beep -= dt;
        if (this.beep > 0) return;
        this.beep = 0.18 + Math.min(1, d / SIGNAL_RANGE) * 1.1;
        const ctx = soundSystem();
        if (!ctx) return;
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.value = d < FINE ? 2600 : 2200;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 4000;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.05, t + 0.005);
        gain.gain.setValueAtTime(0.05, t + 0.07);
        gain.gain.linearRampToValueAtTime(0, t + 0.08);
        osc.connect(filter).connect(gain).connect(soundOutput());
        osc.start(t);
        osc.stop(t + 0.1);
    }

    // the shovel biting into the hard debris, and the snow thrown aside
    private shovelSound(bite: boolean) {
        const ctx = soundSystem();
        if (!ctx) return;
        const t = ctx.currentTime;
        const length = bite ? 0.2 : 0.34;
        const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = bite ? 1500 : 620;
        filter.Q.value = 0.8;
        const gain = ctx.createGain();
        gain.gain.value = bite ? 0.15 : 0.09;
        src.connect(filter).connect(gain).connect(soundOutput());
        src.start(t);
    }

    // ---------- WHAT YOU SEE ----------

    private addEntity(name: string, b: MeshBuilder, x: number, y: number, z: number, yaw = 0): pc.Entity {
        const e = new pc.Entity(name);
        e.addComponent('render', { meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), this.material)], castShadows: true, receiveShadows: true });
        e.setPosition(x, y, z);
        e.setEulerAngles(0, yaw, 0);
        app.root.addChild(e);
        this.props.push(e);
        return e;
    }

    // a ski sticking up out of the snow, tip first
    private addSki(x: number, z: number) {
        const b = new MeshBuilder();
        b.transform = new pc.Mat4().setTRS(new pc.Vec3(0, 0.45, 0), new pc.Quat().setFromEulerAngles(62, 0, 14), pc.Vec3.ONE);
        b.addRoundedBox([0, 0, 0], [0.09, 0.02, 1.2], 0.3, [210, 40, 36]);
        b.transform = null;
        this.addEntity('Buried skier\'s ski', b, x, this.ground.surfaceHeight(x, z) - 0.1, z, Math.random() * 360);
    }

    // your probe, pushed into the snow (the same one each time)
    private addProbe(x: number, z: number) {
        if (!this.probeStick) {
            const b = new MeshBuilder();
            b.addBeam([0, -0.5, 0], [0.05, 1.1, 0.02], 0.007, [200, 202, 206], 5);
            b.addBeam([0.05, 1.1, 0.02], [0.055, 1.25, 0.022], 0.012, [30, 30, 32], 5);
            this.probeStick = this.addEntity('Avalanche probe', b, x, 0, z);
        }
        this.probeStick.enabled = true;
        this.probeStick.setPosition(x, this.ground.surfaceHeight(x, z), z);
    }

    // the pit, as deep as you've dug (avalancheDebris.ts draws it)
    private drawPit() {
        const { x, z, depth } = this.victim;
        this.avalanche.debris?.dig(x, z, Math.min(1, this.dug / depth), depth, Math.atan2(player.x - x, player.z - z));
    }
}
