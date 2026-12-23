import { soundSystem, soundOutput } from '../audio';

// --------------------------------------------------
// THE CROWD AT YOUR RACE: WHAT YOU HEAR
// No recordings: the crowd is made of many voices, synthesised once in
// the background (each a voice's buzz through its mouth's resonances,
// the "formants" that make an a, an o or an e):
//   MURMUR   while they wait: everyone talking, a babble of syllables
//   CHEER    as you come: long "hoooo!" and "aaah!", "hopp hopp hopp!"
//            (the Swiss cheer), finger whistles
//   CLAPS    many hands, each fan in their own rhythm
// and, live, Swiss cowbells: swung, so each rings a few times in a row,
// clanky sheet metal with the clapper's knock. It all comes from where
// the fans stand (left or right of you), muffled far off and clear up
// close, and echoes off the mountains.
// --------------------------------------------------

const RATE = 32000;                 // samples a second (plenty for a crowd)
const LOOP = 9;                     // seconds of each layer (looped)
const SEAM = 1;                     // seconds crossfaded into its start (no click as it loops)

interface Layers { murmur: AudioBuffer; cheer: AudioBuffer; claps: AudioBuffer }

// the vowels' formants (Hz): a, o, u, e, i, ä
const VOWELS: [number, number, number][] = [[800, 1200, 2500], [500, 900, 2400], [350, 800, 2300], [500, 1800, 2500], [300, 2200, 3000], [650, 1700, 2600]];
const SHOUT_VOWELS = [0, 1, 2, 5];  // (a cheer: aaah, hoooo, uuuh, hey)

let layers: Promise<Layers | null> | null = null;

// Built once, the first time a race's fans come out
function crowdLayers(): Promise<Layers | null> {
    if (!layers) {
        layers = (async () => {
            try {
                const [murmur, cheer] = await Promise.all([renderVoices('murmur', 34), renderVoices('cheer', 30)]);
                return { murmur, cheer, claps: makeClaps(46) };
            } catch {
                return null;            // (no offline audio here: the crowd stays quiet)
            }
        })();
    }
    return layers;
}

// ---------- THE VOICES ----------

async function renderVoices(kind: 'murmur' | 'cheer', voices: number): Promise<AudioBuffer> {
    const total = LOOP + SEAM;
    const ctx = new OfflineAudioContext(2, Math.ceil(total * RATE), RATE);
    const noise = ctx.createBuffer(1, RATE * 2, RATE);
    const n = noise.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    const out = ctx.createGain();
    out.connect(ctx.destination);
    const cheer = kind === 'cheer';

    for (let v = 0; v < voices; v++) {
        const female = Math.random() < 0.45;
        // (shouting, voices go up)
        const f0 = (female ? 215 : 118) * (0.85 + Math.random() * 0.3) * (cheer ? 1.45 : 1);
        const shift = female ? 1.15 : 1;            // (shorter throats: higher formants)
        const buzz = ctx.createOscillator();
        buzz.type = 'sawtooth';
        buzz.frequency.value = f0;
        const breath = ctx.createBufferSource();
        breath.buffer = noise;
        breath.loop = true;
        breath.loopStart = Math.random();
        const breathLevel = ctx.createGain();
        breathLevel.gain.value = cheer ? 0.9 : 0.35;
        const voice = ctx.createGain();
        voice.gain.value = 0;
        buzz.connect(voice);
        breath.connect(breathLevel).connect(voice);
        // the mouth: three resonances
        const mouth = ctx.createGain();
        const formants = [0, 1, 2].map(k => {
            const f = ctx.createBiquadFilter();
            f.type = 'bandpass';
            f.Q.value = [6, 8, 10][k];
            const level = ctx.createGain();
            level.gain.value = [1, 0.55, 0.25][k];
            voice.connect(f).connect(level).connect(mouth);
            return f;
        });
        // nearer and further fans, all around
        const pan = ctx.createStereoPanner();
        pan.pan.value = Math.random() * 1.8 - 0.9;
        const far = ctx.createGain();
        far.gain.value = 0.35 + Math.random() * 0.65;
        mouth.connect(far).connect(pan).connect(out);

        const vowel = (t: number, which: number) => {
            formants.forEach((f, k) => f.frequency.setTargetAtTime(VOWELS[which][k] * shift * (0.95 + Math.random() * 0.1), t, 0.02));
        };
        const g = voice.gain, p = buzz.frequency;
        let t = Math.random() * (cheer ? 1.5 : 0.6);
        while (t < total) {
            if (!cheer) {
                // talking: syllables, a phrase at a time, the voice falling at its end
                const syllables = 3 + Math.floor(Math.random() * 9);
                const pitch = f0 * (0.92 + Math.random() * 0.16);
                for (let s = 0; s < syllables && t < total; s++) {
                    const length = 0.07 + Math.random() * 0.18, loud = 0.25 + Math.random() * 0.25;
                    vowel(t, Math.floor(Math.random() * VOWELS.length));
                    p.setTargetAtTime(pitch * (1 - 0.15 * s / syllables) * (0.95 + Math.random() * 0.1), t, 0.03);
                    g.setTargetAtTime(loud, t, 0.015);
                    g.setTargetAtTime(0.02, t + length, 0.025);
                    t += length + 0.02 + Math.random() * 0.07;
                }
                t += 0.3 + Math.random() * 1.6;     // (listening)
            } else {
                const what = Math.random();
                if (what < 0.32) {
                    // "hopp hopp hopp!" (or four): short, punched out
                    const count = 3 + Math.floor(Math.random() * 2), step = 0.3 + Math.random() * 0.08;
                    for (let s = 0; s < count && t < total; s++) {
                        vowel(t, 1);
                        p.setValueAtTime(f0 * 1.1, t);
                        g.setTargetAtTime(0.9, t, 0.008);
                        g.setTargetAtTime(0, t + 0.13, 0.02);
                        t += step;
                    }
                } else if (what < 0.42) {
                    // "al-lez!": two syllables, the second higher and long
                    vowel(t, 0);
                    p.setValueAtTime(f0, t);
                    g.setTargetAtTime(0.7, t, 0.01);
                    g.setTargetAtTime(0.1, t + 0.14, 0.02);
                    vowel(t + 0.2, 3);
                    p.setTargetAtTime(f0 * 1.25, t + 0.2, 0.05);
                    g.setTargetAtTime(0.95, t + 0.2, 0.01);
                    g.setTargetAtTime(0, t + 0.75, 0.08);
                    t += 0.95;
                } else {
                    // a long shout: "hoooooo!", "aaaah!", rising then falling away
                    const length = 0.5 + Math.random() * 1.3;
                    vowel(t, SHOUT_VOWELS[Math.floor(Math.random() * SHOUT_VOWELS.length)]);
                    p.setValueAtTime(f0 * 0.9, t);
                    p.linearRampToValueAtTime(f0 * (1.2 + Math.random() * 0.3), t + length * 0.4);
                    p.linearRampToValueAtTime(f0 * 0.85, t + length);
                    g.setTargetAtTime(0.85, t, 0.05);
                    g.setTargetAtTime(0, t + length, 0.12);
                    t += length;
                }
                t += 0.15 + Math.random() * 0.9;
            }
        }
        buzz.start(0);
        breath.start(0, breath.loopStart);
    }

    // and a few finger whistles in the cheering
    if (cheer) {
        for (let w = 0; w < 4; w++) {
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            const level = ctx.createGain();
            level.gain.value = 0;
            const pan = ctx.createStereoPanner();
            pan.pan.value = Math.random() * 1.6 - 0.8;
            osc.connect(level).connect(pan).connect(out);
            let t = Math.random() * 3;
            while (t < total) {
                const base = 1900 + Math.random() * 900;
                // "fiu-fiiiit": down, then up and held
                osc.frequency.setValueAtTime(base * 1.15, t);
                osc.frequency.linearRampToValueAtTime(base * 0.8, t + 0.18);
                osc.frequency.linearRampToValueAtTime(base * 1.3, t + 0.45);
                level.gain.setTargetAtTime(0.09, t, 0.01);
                level.gain.setTargetAtTime(0.02, t + 0.2, 0.02);
                level.gain.setTargetAtTime(0.1, t + 0.27, 0.01);
                level.gain.setTargetAtTime(0, t + 0.8, 0.04);
                t += 2 + Math.random() * 5;
            }
            osc.start(0);
        }
    }

    const rendered = await ctx.startRendering();
    return seamless(rendered, true);
}

// ---------- THE CLAPS ----------

function makeClaps(clappers: number): AudioBuffer {
    const total = Math.ceil((LOOP + SEAM) * RATE);
    const left = new Float32Array(total), right = new Float32Array(total);
    for (let c = 0; c < clappers; c++) {
        const rate = 3 + Math.random() * 1.8;       // claps a second
        const pan = Math.random();
        const loud = 0.3 + Math.random() * 0.7;
        const decay = 0.004 + Math.random() * 0.006;
        let t = Math.random() / rate;
        while (t < LOOP + SEAM) {
            const start = Math.floor(t * RATE), length = Math.floor(decay * 6 * RATE);
            for (let i = 0; i < length && start + i < total; i++) {
                const s = (Math.random() * 2 - 1) * loud * Math.exp(-i / RATE / decay);
                left[start + i] += s * (1 - pan);
                right[start + i] += s * pan;
            }
            t += (1 + (Math.random() - 0.5) * 0.12) / rate;
        }
    }
    // (hands: the cracks' brightness, without the hiss above it)
    for (const data of [left, right]) {
        let low = 0, prev = 0;
        for (let i = 0; i < total; i++) {
            low += (data[i] - low) * 0.45;                  // (above ~3.5 kHz away)
            const high = low - prev * 0.85;                 // (and the thump below ~800 Hz)
            prev = low;
            data[i] = high;
        }
    }
    const buffer = new AudioBuffer({ length: total, numberOfChannels: 2, sampleRate: RATE });
    buffer.copyToChannel(left, 0);
    buffer.copyToChannel(right, 1);
    return seamless(buffer, true);
}

// The first LOOP seconds, with the SEAM after them faded in over its
// start: it loops without a click. (normalise: its loudest at 0.9)
function seamless(buffer: AudioBuffer, normalise: boolean): AudioBuffer {
    const length = LOOP * RATE, seam = SEAM * RATE;
    const out = new AudioBuffer({ length, numberOfChannels: buffer.numberOfChannels, sampleRate: RATE });
    let peak = 0;
    const channels: Float32Array<ArrayBuffer>[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        const src = buffer.getChannelData(c);
        const dst = new Float32Array(length);
        for (let i = 0; i < length; i++) {
            const tail = i < seam && length + i < src.length ? src[length + i] : 0;
            const k = i < seam ? i / seam : 1;
            dst[i] = src[i] * k + tail * (1 - k);
            peak = Math.max(peak, Math.abs(dst[i]));
        }
        channels.push(dst);
    }
    const scale = normalise && peak > 0 ? 0.9 / peak : 1;
    channels.forEach((dst, c) => {
        if (scale !== 1) for (let i = 0; i < dst.length; i++) dst[i] *= scale;
        out.copyToChannel(dst, c);
    });
    return out;
}

// The mountains' echo: a short slap off the nearest slope, then a long
// soft tail
function echoResponse(ctx: AudioContext): AudioBuffer {
    const seconds = 2.4, length = Math.floor(seconds * ctx.sampleRate);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
        const data = buffer.getChannelData(c);
        const slap = Math.floor((0.22 + c * 0.05) * ctx.sampleRate);
        for (let i = 0; i < length; i++) {
            const t = i / ctx.sampleRate;
            data[i] = (Math.random() * 2 - 1) * Math.exp(-t / 0.55) * (t < 0.04 ? t / 0.04 : 1) * 0.35;
            if (Math.abs(i - slap) < 300) data[i] += (Math.random() * 2 - 1) * 0.6 * (1 - Math.abs(i - slap) / 300);
        }
    }
    return buffer;
}

// ---------- LIVE ----------

export interface CrowdHeard {
    loudness: number;               // how much crowd is near (0 none .. 20 a packed finish)
    wild: number;                   // how much of it is going wild (0..1)
    pan: number;                    // where it is: -1 left .. 1 right
    distance: number;               // metres to it (on average)
}

export class CrowdSound {
    private nodes: {
        murmur: GainNode; cheer: GainNode; claps: GainNode;
        muffle: BiquadFilterNode; pan: StereoPannerNode; bells: GainNode; sources: AudioBufferSourceNode[]; out: GainNode;
    } | null = null;
    private wanted = false;
    private starting = false;
    private bellClock = 0;
    private boost = 0;              // the finish's roar

    start() {
        this.wanted = true;
    }

    stop() {
        this.wanted = false;
        const nodes = this.nodes;
        this.nodes = null;
        const ctx = soundSystem();
        if (!nodes || !ctx) return;
        nodes.out.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
        setTimeout(() => {
            for (const s of nodes.sources) { try { s.stop(); } catch { /* (already stopped) */ } }
            nodes.out.disconnect();
        }, 2500);
    }

    // crossing the finish: a roar and every cowbell going
    roar() {
        this.boost = 1;
        this.bellClock = 0;
    }

    update(dt: number, heard: CrowdHeard) {
        const ctx = soundSystem();
        if (!ctx || !this.wanted) return;
        if (!this.nodes) {
            this.build(ctx);
            return;
        }
        const n = this.nodes, now = ctx.currentTime;
        this.boost = Math.max(0, this.boost - dt / 6);
        const near = Math.min(1, heard.loudness / 12);
        const wild = Math.max(heard.wild, this.boost);
        const level = Math.max(near, this.boost);
        n.murmur.gain.setTargetAtTime(0.16 * level * (1 - 0.7 * wild), now, 0.4);
        n.cheer.gain.setTargetAtTime(0.3 * level * wild * (1 + 0.5 * this.boost), now, 0.25);
        n.claps.gain.setTargetAtTime(0.07 * level * (0.35 + 0.65 * (1 - wild)), now, 0.4);
        // (far off: only the low part of it carries)
        n.muffle.frequency.setTargetAtTime(900 + 9000 * Math.exp(-heard.distance / 90), now, 0.3);
        n.pan.pan.setTargetAtTime(Math.max(-0.75, Math.min(0.75, heard.pan * 0.75)), now, 0.3);

        // cowbells: more of them the wilder it is
        this.bellClock -= dt * (0.4 + 3 * level * wild + 6 * this.boost);
        if (this.bellClock <= 0 && level > 0.08) {
            this.bellClock = 0.6 + Math.random() * 1.2;
            this.ringBell(ctx, n.bells, Math.min(1, 0.25 + level * 0.75), heard.pan + (Math.random() - 0.5) * 0.8);
        }
    }

    private build(ctx: AudioContext) {
        if (this.starting) return;
        this.starting = true;
        crowdLayers().then(l => {
            this.starting = false;
            if (!l || !this.wanted || this.nodes) return;
            const out = ctx.createGain();
            out.gain.value = 1;
            const muffle = ctx.createBiquadFilter();
            muffle.type = 'lowpass';
            muffle.frequency.value = 3000;
            muffle.Q.value = 0.5;
            const pan = ctx.createStereoPanner();
            const echo = ctx.createConvolver();
            echo.buffer = echoResponse(ctx);
            const wet = ctx.createGain();
            wet.gain.value = 0.28;
            muffle.connect(pan).connect(out);
            pan.connect(echo).connect(wet).connect(out);
            out.connect(soundOutput());
            const sources: AudioBufferSourceNode[] = [];
            const layer = (buffer: AudioBuffer) => {
                const source = ctx.createBufferSource();
                source.buffer = buffer;
                source.loop = true;
                const gain = ctx.createGain();
                gain.gain.value = 0;
                source.connect(gain).connect(muffle);
                source.start(0, Math.random() * LOOP);
                sources.push(source);
                return gain;
            };
            // (the cowbells skip the muffling: each is panned on its own)
            const bells = ctx.createGain();
            bells.connect(out);
            bells.connect(echo);
            this.nodes = { murmur: layer(l.murmur), cheer: layer(l.cheer), claps: layer(l.claps), muffle, pan, bells, sources, out };
        });
    }

    // A cowbell, swung: a few strikes, the clapper hitting one side then
    // the other. Hammered sheet metal: clanky partials that don't fit a
    // note, and the clapper's dull knock.
    private ringBell(ctx: AudioContext, into: AudioNode, volume: number, pan: number) {
        const size = Math.random();                       // (a big bell: lower and longer)
        const base = 900 - size * 520;
        const strikes = 3 + Math.floor(Math.random() * 6);
        const step = 0.17 + Math.random() * 0.08 + size * 0.06;
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-0.9, Math.min(0.9, pan));
        panner.connect(into);
        const ratios = [1, 1.52, 2.07, 2.81, 3.6].map(r => r * (0.98 + Math.random() * 0.04));
        const start = ctx.currentTime + 0.02;
        for (let s = 0; s < strikes; s++) {
            const t = start + s * step + (Math.random() - 0.5) * 0.03;
            const hit = volume * 0.05 * (s % 2 ? 0.65 : 1) * (0.8 + Math.random() * 0.4);
            ratios.forEach((ratio, k) => {
                const osc = ctx.createOscillator();
                osc.type = k === 0 ? 'triangle' : 'sine';
                osc.frequency.value = base * ratio;
                const g = ctx.createGain();
                const ring = (0.45 + size * 0.5) / (1 + k * 0.6);
                g.gain.setValueAtTime(0, t);
                g.gain.linearRampToValueAtTime(hit * [1, 0.7, 0.55, 0.4, 0.3][k], t + 0.003);
                g.gain.exponentialRampToValueAtTime(0.0001, t + ring);
                osc.connect(g).connect(panner);
                osc.start(t);
                osc.stop(t + ring + 0.05);
            });
            // the knock
            const knock = ctx.createBufferSource();
            const length = Math.floor(ctx.sampleRate * 0.02);
            const data = ctx.createBuffer(1, length, ctx.sampleRate);
            const d = data.getChannelData(0);
            for (let i = 0; i < length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.2));
            knock.buffer = data;
            const band = ctx.createBiquadFilter();
            band.type = 'bandpass';
            band.frequency.value = 1800 + Math.random() * 1200;
            band.Q.value = 2;
            const kg = ctx.createGain();
            kg.gain.value = hit * 0.8;
            knock.connect(band).connect(kg).connect(panner);
            knock.start(t);
        }
        setTimeout(() => panner.disconnect(), (strikes * step + 2) * 1000);
    }
}

// Built in the background when you come up to a race's start, so the
// crowd is ready by the time you race
export function prepareCrowd() {
    void crowdLayers();
}

// (for the tests: the layers, once built)
export function crowdLayersForTest() {
    return crowdLayers();
}
