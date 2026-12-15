import * as pc from 'playcanvas';
import { soundSystem, soundOutput, makeLoop, addFlutter, glideTo, burst, thump, type Loop } from '../audio';
import { clockMinutes, clockTotal, clockJumps } from '../dayClock';

// --------------------------------------------------
// THE SOUNDS OF THE WORLD AROUND YOU
// (the skier's own sounds and the weather's wind are in audio.ts)
//   - the lifts' machinery humming in their stations, and the
//     "ka-chunk" of each chair or cabin passing through
//   - the snow groomers' diesel engines and clattering tracks at night
//   - Zermatt's church bells striking the quarters and the hours
//   - chatter and clinking glasses at busy restaurants (lunch on the
//     mountain; après-ski and dinner in the village)
// Each comes from where it is: quieter and duller further away (the air
// swallows the high sounds), from the left or right, and the bells arrive
// late from far away (sound takes about 3 seconds a kilometre).
// --------------------------------------------------

export interface Station { x: number; y: number; z: number; kind: string; interval: number; open: boolean }
export interface SoundPlaces {
    stations: () => Station[];
    snowcat: (x: number, z: number) => { x: number; y: number; z: number } | null;
    church: { x: number; y: number; z: number } | null;
    restaurants: { x: number; y: number; z: number; mountain: boolean }[];
}

const SPEED_OF_SOUND = 343;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const random = (a: number, b: number) => a + Math.random() * (b - a);

// How a sound at (x, y, z) is heard from the camera: loudness (1 right
// there, halved at `reach` metres), left/right, and the distance
function hear(camera: pc.Entity, x: number, y: number, z: number, reach: number) {
    const at = camera.getPosition();
    const dx = x - at.x, dy = y - at.y, dz = z - at.z;
    const distance = Math.hypot(dx, dy, dz);
    const right = camera.right;
    const pan = clamp((dx * right.x + dy * right.y + dz * right.z) / Math.max(distance, 1), -1, 1) * 0.75;
    return { near: reach / (reach + distance), pan, distance };
}

// The air dulls far sounds: the highest pitch left at that distance
const airCutoff = (distance: number, top: number) => clamp(top / (1 + distance / 250), 300, top);

// Quarter-hour bell and hour bell (big church bells, Hz of their strike note)
const QUARTER_BELL = 392;
const HOUR_BELL = 294;
// A bell's partials (as a ratio of the strike note), how loud, and seconds
// to die away: the low hum lingers longest
const PARTIALS: [number, number, number][] = [
    [0.25, 0.35, 9], [0.5, 0.4, 6], [0.6, 0.3, 4.5], [0.75, 0.12, 3.5],
    [1, 0.55, 4], [1.25, 0.2, 2.2], [1.5, 0.16, 1.8], [2, 0.1, 1.2], [2.66, 0.06, 0.8]
];

export class WorldSounds {
    private readonly places: SoundPlaces;
    private ready = false;
    // lift machinery
    private liftHum!: Loop;
    private liftWhir!: Loop;
    private clack = 0;
    // a snow groomer
    private engine!: Loop;
    private engineRumble!: OscillatorNode;
    private tracks!: Loop;
    // restaurant chatter: three "voice" bands that flicker like talk
    private voices: Loop[] = [];
    private clinkClock = 0;
    private laughClock = 4;
    // the bells
    private lastQuarter = -1;
    private jumps = -1;

    constructor(places: SoundPlaces) {
        this.places = places;
    }

    // (the sound system only starts on your first key press or click)
    private build(ctx: AudioContext): void {
        const brown = (frequency: number, q = 0.7) => makeLoop(brownNoiseOf(ctx), 'lowpass', frequency, q);
        // lift: a deep electric hum and the whir of the big wheel
        this.liftHum = brown(160, 1.2);
        const hum = ctx.createOscillator();
        hum.type = 'sawtooth';
        hum.frequency.value = 50;
        const humLevel = ctx.createGain();
        humLevel.gain.value = 0.25;
        hum.connect(humLevel).connect(this.liftHum.filter);
        hum.start();
        this.liftWhir = makeLoop(whiteNoiseOf(ctx), 'bandpass', 420, 2.5);
        addFlutter(this.liftWhir, 3.2, 0.3);

        // snow groomer: a diesel's uneven throb and the tracks' clatter
        this.engine = brown(190, 1.6);
        this.engineRumble = ctx.createOscillator();
        this.engineRumble.type = 'sawtooth';
        this.engineRumble.frequency.value = 34;
        const engineLevel = ctx.createGain();
        engineLevel.gain.value = 0.5;
        this.engineRumble.connect(engineLevel).connect(this.engine.filter);
        this.engineRumble.start();
        addFlutter(this.engine, 8.5, 0.35);
        this.tracks = makeLoop(whiteNoiseOf(ctx), 'bandpass', 1100, 1.8);
        addFlutter(this.tracks, 11, 0.9);

        // chatter: the bands of human voices (vowels)
        this.voices = [[480, 3.5], [1250, 4], [2500, 5]].map(([f, q]) => makeLoop(whiteNoiseOf(ctx), 'bandpass', f, q));
        this.ready = true;
    }

    update(dt: number, camera: pc.Entity): void {
        const ctx = soundSystem();
        if (!ctx) return;
        if (!this.ready) this.build(ctx);
        if (dt <= 0) return;
        this.lifts(dt, camera);
        this.groomer(camera);
        this.chatter(dt, camera);
        this.bells(camera);
    }

    // ---------- LIFTS ----------
    private lifts(dt: number, camera: pc.Entity): void {
        const at = camera.getPosition();
        let best: Station | null = null, bestD = 160;
        for (const s of this.places.stations()) {
            if (!s.open) continue;
            const d = Math.hypot(s.x - at.x, s.z - at.z);
            if (d < bestD) { bestD = d; best = s; }
        }
        if (!best) {
            glideTo(this.liftHum.gain.gain, 0, 0.5);
            glideTo(this.liftWhir.gain.gain, 0, 0.5);
            return;
        }
        const big = best.kind === 'gondola' || best.kind === 'tram' ? 1.4 : best.kind === 'chair' ? 1 : 0.55;
        const h = hear(camera, best.x, best.y + 4, best.z, 14);
        const fade = 1 - clamp((h.distance - 110) / 50, 0, 1);      // (no jump at the edge)
        glideTo(this.liftHum.gain.gain, 0.22 * big * h.near * fade, 0.3);
        glideTo(this.liftWhir.gain.gain, 0.08 * big * h.near * fade, 0.3);
        glideTo(this.liftWhir.filter.frequency, airCutoff(h.distance, 420), 0.3);
        glideTo(this.liftHum.pan.pan, h.pan, 0.2);
        glideTo(this.liftWhir.pan.pan, h.pan, 0.2);
        // each chair or cabin rolling through the station: "ka-chunk"
        if (best.interval > 0) {
            this.clack += dt;
            if (this.clack >= best.interval) {
                this.clack = 0;
                const loud = big * h.near * fade;
                thump(0.16 * loud, 120, 0.14, 0, h.pan);
                thump(0.12 * loud, 105, 0.14, 0.16, h.pan);
                burst({ volume: 0.07 * loud, seconds: 0.05, frequency: airCutoff(h.distance, 2600), type: 'bandpass', q: 3, pan: h.pan });
                burst({ volume: 0.05 * loud, seconds: 0.05, frequency: airCutoff(h.distance, 2200), type: 'bandpass', q: 3, pan: h.pan, delay: 0.16 });
            }
        }
    }

    // ---------- SNOW GROOMERS ----------
    private groomer(camera: pc.Entity): void {
        const at = camera.getPosition();
        const cat = this.places.snowcat(at.x, at.z);
        if (!cat) {
            glideTo(this.engine.gain.gain, 0, 0.8);
            glideTo(this.tracks.gain.gain, 0, 0.8);
            return;
        }
        const h = hear(camera, cat.x, cat.y + 1.5, cat.z, 30);
        const fade = 1 - clamp((h.distance - 350) / 150, 0, 1);
        glideTo(this.engine.gain.gain, 0.55 * h.near * fade, 0.3);
        glideTo(this.engine.filter.frequency, airCutoff(h.distance, 260), 0.3);
        glideTo(this.engine.pan.pan, h.pan, 0.2);
        glideTo(this.engineRumble.frequency, 33 + Math.random() * 2, 0.4);
        glideTo(this.tracks.gain.gain, 0.16 * h.near * h.near * fade, 0.3);
        glideTo(this.tracks.filter.frequency, airCutoff(h.distance, 1100), 0.3);
        glideTo(this.tracks.pan.pan, h.pan, 0.2);
    }

    // ---------- RESTAURANTS ----------
    // How busy: mountain restaurants at lunch; village ones at lunch,
    // for après-ski and dinner
    private busy(mountain: boolean): number {
        const m = clockMinutes();
        const hump = (from: number, peak: number, to: number) =>
            m <= from || m >= to ? 0 : m < peak ? (m - from) / (peak - from) : 1 - (m - peak) / (to - peak);
        if (mountain) return Math.max(0.25 * hump(540, 600, 990), hump(660, 765, 900));
        return Math.max(hump(660, 765, 870), 0.8 * hump(930, 1020, 1140), hump(1110, 1230, 1380));
    }

    private chatter(dt: number, camera: pc.Entity): void {
        const at = camera.getPosition();
        let best: SoundPlaces['restaurants'][number] | null = null, bestD = 90;
        for (const r of this.places.restaurants) {
            const d = Math.hypot(r.x - at.x, r.z - at.z);
            if (d < bestD) { bestD = d; best = r; }
        }
        const busy = best ? this.busy(best.mountain) : 0;
        if (!best || busy <= 0.02) {
            for (const v of this.voices) glideTo(v.gain.gain, 0, 0.5);
            return;
        }
        const h = hear(camera, best.x, best.y + 1.5, best.z, 10);
        const fade = 1 - clamp((h.distance - 60) / 30, 0, 1);
        const level = busy * h.near * fade;
        // talk flickers: each band jumps to a new loudness every frame
        // (syllables), softly smoothed
        this.voices.forEach((v, i) => {
            glideTo(v.gain.gain, level * [0.26, 0.16, 0.06][i] * random(0.25, 1), 0.07);
            glideTo(v.pan.pan, h.pan + random(-0.25, 0.25), 0.1);
        });
        // glasses and cutlery clinking
        this.clinkClock -= dt * busy * 1.4;
        if (this.clinkClock <= 0) {
            this.clinkClock = random(0.3, 1.6);
            this.clink(level, h.pan + random(-0.3, 0.3), airCutoff(h.distance, 5000));
        }
        // now and then someone laughs ("ha-ha-ha")
        this.laughClock -= dt * busy;
        if (this.laughClock <= 0) {
            this.laughClock = random(4, 12);
            const pitch = random(550, 950), beats = 3 + Math.floor(Math.random() * 3);
            for (let k = 0; k < beats; k++) {
                burst({
                    volume: 0.09 * level * (1 - k / (beats + 1)), seconds: 0.11, attack: 0.02,
                    frequency: pitch * (1 - k * 0.04), type: 'bandpass', q: 6, pan: h.pan + random(-0.3, 0.3), delay: k * 0.16
                });
            }
        }
    }

    private clink(level: number, pan: number, top: number): void {
        const ctx = soundSystem()!;
        const start = ctx.currentTime;
        const pitch = Math.min(top, random(2400, 4600));
        const ring = ctx.createOscillator();
        ring.frequency.value = pitch;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.035 * level, start + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + random(0.15, 0.4));
        const panner = ctx.createStereoPanner();
        panner.pan.value = clamp(pan, -1, 1);
        ring.connect(gain).connect(panner).connect(soundOutput());
        ring.start(start);
        ring.stop(start + 0.45);
    }

    // ---------- CHURCH BELLS ----------
    // The quarters on a higher bell (1, 2, 3 strokes; 4 at the full hour),
    // then the hours on the big bell, from 6:00 to 22:00 (quiet at night)
    private bells(camera: pc.Entity): void {
        const quarter = Math.floor(clockTotal() / 15);
        const jumped = clockJumps() !== this.jumps;
        this.jumps = clockJumps();
        const was = this.lastQuarter;
        this.lastQuarter = quarter;
        const church = this.places.church;
        // (not after a skip ahead, nor at the start)
        if (!church || was < 0 || jumped || quarter !== was + 1) return;
        const minutes = clockMinutes();
        const hour = Math.floor(minutes / 60) % 24;
        if (hour < 6 || hour > 22 || (hour === 22 && minutes % 60 >= 15)) return;
        const h = hear(camera, church.x, church.y + 30, church.z, 150);
        if (h.distance > 4000) return;
        const delay = h.distance / SPEED_OF_SOUND;
        const top = airCutoff(h.distance, 6000);
        const q = Math.floor((minutes % 60) / 15) || 4;
        let t = delay;
        for (let k = 0; k < q; k++, t += 1.6) this.strike(QUARTER_BELL, h.near, h.pan, top, t);
        if (q === 4) {
            t += 1.4;
            const strokes = hour % 12 || 12;
            for (let k = 0; k < strokes; k++, t += 2.4) this.strike(HOUR_BELL, h.near, h.pan, top, t);
        }
    }

    // One stroke of a bell: the clapper's clang, then its partials ringing on
    private strike(note: number, near: number, pan: number, top: number, delay: number): void {
        const ctx = soundSystem()!;
        const start = ctx.currentTime + delay;
        const dull = ctx.createBiquadFilter();
        dull.type = 'lowpass';
        dull.frequency.value = top;
        const panner = ctx.createStereoPanner();
        panner.pan.value = pan;
        dull.connect(panner).connect(soundOutput());
        for (const [ratio, loud, seconds] of PARTIALS) {
            const f = note * ratio * random(0.998, 1.002);
            if (f > top * 1.2) continue;
            const tone = ctx.createOscillator();
            tone.frequency.value = f;
            const gain = ctx.createGain();
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(0.32 * loud * near, start + 0.004);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
            tone.connect(gain).connect(dull);
            tone.start(start);
            tone.stop(start + seconds + 0.05);
        }
        burst({ volume: 0.12 * near, seconds: 0.06, frequency: Math.min(top, 2200), type: 'bandpass', q: 2, pan, delay });
    }
}

// (the noise the loops play, made once)
let white: AudioBuffer | null = null, brownBuffer: AudioBuffer | null = null;
function whiteNoiseOf(ctx: AudioContext): AudioBuffer {
    if (!white) {
        white = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
        const d = white.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return white;
}
function brownNoiseOf(ctx: AudioContext): AudioBuffer {
    if (!brownBuffer) {
        brownBuffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
        const d = brownBuffer.getChannelData(0);
        let last = 0;
        for (let i = 0; i < d.length; i++) {
            last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
            d[i] = last * 3.5;
        }
    }
    return brownBuffer;
}
