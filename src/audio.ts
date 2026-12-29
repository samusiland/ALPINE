// --------------------------------------------------
// SOUND
//
// Every sound is made in code with the browser's Web Audio API: no sound
// files. Most sounds start from "noise" (random hiss), shaped by filters:
//   - low-pass filter: keeps the deep part (rumble, wind)
//   - high-pass filter: keeps the bright part (hiss, ice)
//   - band-pass filter: keeps one band (the "zzz" of a carving edge)
//
// There are three kinds of sound:
//   - LOOPS play all the time; only their volume, pitch and left/right
//     position change with what the skier is doing (wind, carving...)
//   - ONE-SHOTS play once on an event (edge set, pole plant, landing...)
//   - GRAINS are tiny clicks of snow (a few milliseconds each), played
//     many times a second at random: together they make the crackle of
//     skis running over real snow crystals
//
// Sounds are in stereo: a left turn is heard more on the left, a tree
// passing on the right whooshes past on the right.
//
// Browsers only allow sound after the player clicks or presses a key,
// so the sound system starts on the first click/key press.
// --------------------------------------------------

import { player, type PlayerFrame } from './player';
import { settings } from './settings';
import { offPisteAmount, noSnowAt } from './world/ground';
import { findTreeCollision } from './world/obstacles';
import { sunAt, clockMinutes } from './dayClock';
import { snowHere } from './snowConditions';
import { fall } from './falls';

let context: AudioContext | null = null;
let master: GainNode;
let whiteNoise: AudioBuffer;
let brownNoise: AudioBuffer;

export interface Loop {
    gain: GainNode;              // volume
    filter: BiquadFilterNode;    // tone (which part of the noise we hear)
    pan: StereoPannerNode;       // -1 left ... +1 right
}

// Wind
let windLeft: Loop, windRight: Loop;   // rushing air, one per ear
let windRoar: Loop;                    // deep buffeting at high speed
let whistle: Loop;                     // air whistling past the helmet
let flap: Loop;                        // the baggy jacket flapping
let ambientLeft: Loop, ambientRight: Loop;  // the weather's own wind
let howl: Loop;                        // a storm howling over the ridges
// Skis
let glide: Loop;       // skis running straight on the snow
let carveRip: Loop;    // the edge slicing into the snow in a turn
let carveBody: Loop;   // the deep "pressure" of a hard carve
let scrape: Loop;      // skidding: braking and hockey stops
let rockScrape: Loop;  // steel edges grinding over bare rock
let rockRumble: Loop;  // a body tumbling down the rocks
let spray: Loop;       // snow sprayed into the air while skidding
let grind: Loop;       // sliding on a rail or box (snowpark)
let motor: Loop;       // the moving carpet's motor
let avalancheRoar: Loop;      // a slide: the deep roar of the snow
let avalancheHiss: Loop;      // ...and the hiss of its powder cloud

// ---------- BUILDING BLOCKS ----------

// A few seconds of random noise. Brown noise is "deeper" than white
// noise (each sample drifts from the last one), which sounds like wind.
function makeNoise(seconds: number, brown: boolean): AudioBuffer {
    const ctx = context!;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        if (brown) {
            last = (last + 0.02 * white) / 1.02;
            data[i] = last * 3.5;
        } else {
            data[i] = white;
        }
    }
    return buffer;
}

// A noise sound that plays forever through a filter; starts silent
export function makeLoop(noise: AudioBuffer, type: BiquadFilterType, frequency: number, q = 0.7, panning = 0): Loop {
    const ctx = context!;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    // Slightly different speeds stop two loops of the same noise sounding alike
    source.playbackRate.value = 0.9 + Math.random() * 0.2;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    const pan = ctx.createStereoPanner();
    pan.pan.value = panning;

    source.connect(filter).connect(gain).connect(pan).connect(master);
    source.start(0, Math.random() * noise.duration);
    return { gain, filter, pan };
}

// Adds a steady "flutter" (a quick regular wobble in volume) to a loop.
// Returns the wobble's oscillator so its speed can change later.
export function addFlutter(loop: Loop, rate: number, depth: number): OscillatorNode {
    const ctx = context!;
    const flutter = ctx.createOscillator();
    flutter.frequency.value = rate;
    const amount = ctx.createGain();
    amount.gain.value = depth;
    const wobble = ctx.createGain();
    wobble.gain.value = 1;
    flutter.connect(amount).connect(wobble.gain);

    loop.filter.disconnect();
    loop.filter.connect(wobble).connect(loop.gain);
    flutter.start();
    return flutter;
}

// Glides a value smoothly instead of jumping (jumps would click)
export function glideTo(param: AudioParam, value: number, smoothing = 0.06) {
    param.setTargetAtTime(value, context!.currentTime, smoothing);
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const random = (min: number, max: number) => min + Math.random() * (max - min);

let carveFlutter: OscillatorNode;
let rockClock = 0;
let iceClock = 0;
let flapFlutter: OscillatorNode;

function startAudio() {
    if (context) {
        if (context.state === 'suspended') void context.resume();
        return;
    }
    context = new AudioContext();
    const ctx = context;

    // Everything goes through one volume knob and a compressor, so lots of
    // sounds at once can't get painfully loud or crackle
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(compressor).connect(ctx.destination);

    whiteNoise = makeNoise(3, false);
    brownNoise = makeNoise(4, true);

    windLeft = makeLoop(brownNoise, 'lowpass', 300, 0.7, -0.75);
    windRight = makeLoop(brownNoise, 'lowpass', 300, 0.7, 0.75);
    windRoar = makeLoop(brownNoise, 'lowpass', 110, 1.2);
    whistle = makeLoop(whiteNoise, 'bandpass', 1200, 9);
    flap = makeLoop(brownNoise, 'bandpass', 220, 1.1);
    flapFlutter = addFlutter(flap, 9, 0.85);
    ambientLeft = makeLoop(brownNoise, 'lowpass', 400, 0.7, -0.6);
    ambientRight = makeLoop(brownNoise, 'lowpass', 400, 0.7, 0.6);
    howl = makeLoop(whiteNoise, 'bandpass', 450, 7);

    glide = makeLoop(whiteNoise, 'bandpass', 3000, 0.5);
    carveRip = makeLoop(whiteNoise, 'bandpass', 1100, 2.2);
    carveFlutter = addFlutter(carveRip, 22, 0.25);
    carveBody = makeLoop(brownNoise, 'lowpass', 260, 1.5);
    scrape = makeLoop(whiteNoise, 'bandpass', 2000, 0.9);
    rockScrape = makeLoop(whiteNoise, 'bandpass', 650, 1.6);
    rockRumble = makeLoop(brownNoise, 'lowpass', 170, 1.2);
    spray = makeLoop(whiteNoise, 'highpass', 4500, 0.7);
    grind = makeLoop(whiteNoise, 'bandpass', 3600, 9);
    motor = makeLoop(brownNoise, 'lowpass', 160);
    avalancheRoar = makeLoop(brownNoise, 'lowpass', 90, 1.4);
    avalancheHiss = makeLoop(brownNoise, 'bandpass', 700, 0.6);
    buildHelicopter();

    // Rails also ring a little: a few metal "tones" under the grind
    for (const tone of [523, 1347, 2210, 3170]) {
        const oscillator = ctx.createOscillator();
        oscillator.frequency.value = tone;
        const level = ctx.createGain();
        level.gain.value = 0.04;
        oscillator.connect(level).connect(grind.gain);
        oscillator.start();
    }
    // The carpet motor also hums
    const hum = ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 50;
    const humLevel = ctx.createGain();
    humLevel.gain.value = 0.15;
    hum.connect(humLevel).connect(motor.gain);
    hum.start();
}

// For the sounds of the world around you (resort/worldSounds.ts): the
// sound system, once it has started
export function soundSystem(): AudioContext | null {
    return context;
}
export function soundOutput(): GainNode {
    return master;
}

window.addEventListener('pointerdown', startAudio);
window.addEventListener('keydown', startAudio);

// ---------- ONE-SHOT SOUNDS ----------

interface Burst {
    volume: number;
    seconds: number;
    frequency: number;
    type?: BiquadFilterType;   // default low-pass
    q?: number;
    sweepTo?: number;          // the filter slides to this frequency (a "swish")
    attack?: number;           // seconds to fade in (0.005 = a sharp click)
    pan?: number;
    delay?: number;
    brown?: boolean;           // deep noise instead of bright noise
}

// A short burst of filtered noise that dies away (snow thrown, a crunch...)
export function burst(b: Burst) {
    if (!context || b.volume <= 0.001) return;
    const ctx = context;
    const start = ctx.currentTime + (b.delay ?? 0);
    const attack = b.attack ?? 0.006;
    const noise = b.brown ? brownNoise : whiteNoise;

    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = b.type ?? 'lowpass';
    filter.Q.value = b.q ?? 0.7;
    filter.frequency.setValueAtTime(b.frequency, start);
    if (b.sweepTo) filter.frequency.exponentialRampToValueAtTime(b.sweepTo, start + b.seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(b.volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(b.seconds, attack + 0.01));
    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(b.pan ?? 0, -1, 1);

    source.connect(filter).connect(gain).connect(pan).connect(master);
    source.start(start, Math.random() * (noise.duration - b.seconds - 0.1));
    source.stop(start + b.seconds + 0.05);
}

// A deep "thud" (a tone that drops in pitch quickly), felt more than heard
// Hard snow breaking (a chunk of avalanche debris on your skis)
export function crunch(strength: number) {
    thump(0.3 * strength, 85, 0.14);
    burst({ volume: 0.3 * strength, seconds: 0.16, frequency: 1900, sweepTo: 700 });
    for (let i = 0; i < 5; i++) burst({ volume: 0.09 * strength, seconds: 0.03, frequency: random(1500, 3200), type: 'bandpass', q: 3, delay: random(0.01, 0.16) });
}

export function thump(volume: number, pitch: number, seconds = 0.25, delay = 0, panning = 0) {
    if (!context || volume <= 0.001) return;
    const ctx = context;
    const start = ctx.currentTime + delay;

    const oscillator = ctx.createOscillator();
    oscillator.frequency.setValueAtTime(pitch, start);
    oscillator.frequency.exponentialRampToValueAtTime(pitch * 0.45, start + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    const pan = ctx.createStereoPanner();
    pan.pan.value = panning;

    oscillator.connect(gain).connect(pan).connect(master);
    oscillator.start(start);
    oscillator.stop(start + seconds + 0.05);
}

// One snow crystal cracking: a click of a few milliseconds
function grain(volume: number, soft: number, panning: number, delay = 0) {
    burst({
        volume,
        seconds: random(0.004, 0.012) + soft * 0.04,
        frequency: soft > 0.5 ? random(500, 1400) : random(2200, 7000),
        type: soft > 0.5 ? 'lowpass' : 'bandpass',
        q: 1.5,
        attack: 0.001 + soft * 0.01,
        pan: panning,
        delay
    });
}

// A soft two-note chime for landing a trick
export function playTrickChime(sketchy: boolean) {
    if (!context) return;
    const ctx = context;
    const notes = sketchy ? [660] : [784, 1175];
    notes.forEach((note, i) => {
        const start = ctx.currentTime + i * 0.09;
        const oscillator = ctx.createOscillator();
        oscillator.type = 'triangle';
        oscillator.frequency.value = note;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.07, start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
        oscillator.connect(gain).connect(master);
        oscillator.start(start);
        oscillator.stop(start + 0.65);
    });
}

// A lift gate reading your pass: a short electronic double beep
export function playGateBeep() {
    if (!context) return;
    const ctx = context;
    [0, 0.12].forEach(offset => {
        const start = ctx.currentTime + offset;
        const oscillator = ctx.createOscillator();
        oscillator.type = 'square';
        oscillator.frequency.value = 2100;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.025, start + 0.005);
        gain.gain.setValueAtTime(0.025, start + 0.07);
        gain.gain.linearRampToValueAtTime(0, start + 0.08);
        oscillator.connect(gain).connect(master);
        oscillator.start(start);
        oscillator.stop(start + 0.1);
    });
}

// ---- Avalanches ----

// The snowpack collapsing under you: a deep, muffled "whumpf", then a
// sharp crack as the slab breaks away above
export function playWhumpf() {
    if (!context) return;
    thump(0.6, 70, 0.6);
    burst({ volume: 0.35, seconds: 0.5, frequency: 160, brown: true, attack: 0.02 });
    burst({ volume: 0.3, seconds: 0.18, frequency: 2600, type: 'bandpass', q: 1.2, delay: 0.35 });
    burst({ volume: 0.2, seconds: 0.6, frequency: 900, sweepTo: 250, type: 'bandpass', q: 0.8, delay: 0.4 });
}

// A slide on its way: 0 silent .. 1 right on top of you; pan -1 left .. 1 right
export function setAvalancheSound(loudness: number, panning: number) {
    if (!context) return;
    const l = clamp(loudness, 0, 1);
    glideTo(avalancheRoar.gain.gain, 0.9 * l, 0.2);
    glideTo(avalancheHiss.gain.gain, 0.25 * l * l, 0.2);
    glideTo(avalancheRoar.pan.pan, clamp(panning, -1, 1) * 0.6, 0.2);
    glideTo(avalancheHiss.pan.pan, clamp(panning, -1, 1) * 0.6, 0.2);
}

// ---- The helicopter ----
// Three sounds, as a real one makes:
//   - the main rotor's "thwop thwop": each blade passing slaps the air
//     (3 blades at ~6.4 turns a second = ~19 slaps a second). Deep noise
//     pulsed by a sharp periodic wave at the blade rate, plus a low hum
//   - the tail rotor's fast buzz
//   - the turbine's high whine and hiss
// All rise with the rotor's speed (slow "wub... wub" starting up). Far
// away it gets quieter and duller (air swallows the high sounds); inside
// the cabin it's muffled, as through a headset.
interface HeliSound {
    mix: GainNode; muffle: BiquadFilterNode; pan: StereoPannerNode;
    pulse: OscillatorNode; thump: GainNode; hum: OscillatorNode;
    tail: OscillatorNode; tailGain: GainNode;
    whine: OscillatorNode; whineGain: GainNode; hiss: GainNode;
}
let heliSound: HeliSound | null = null;
const BLADE_RATE = 19.3;            // slaps a second at full speed

function buildHelicopter() {
    const ctx = context!;
    const mix = ctx.createGain();
    mix.gain.value = 0;
    const muffle = ctx.createBiquadFilter();
    muffle.type = 'lowpass';
    muffle.frequency.value = 6000;
    const pan = ctx.createStereoPanner();
    mix.connect(muffle).connect(pan).connect(master);

    // the blade slaps: deep noise whose loudness follows narrow pulses
    const noise = ctx.createBufferSource();
    noise.buffer = brownNoise;
    noise.loop = true;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 260;
    low.Q.value = 0.9;
    const thump = ctx.createGain();
    thump.gain.value = 0;
    noise.connect(low).connect(thump).connect(mix);
    noise.start(0, Math.random() * 2);
    const pulse = ctx.createOscillator();
    const harmonics = 10;
    const real = new Float32Array(harmonics + 1), imag = new Float32Array(harmonics + 1);
    for (let k = 1; k <= harmonics; k++) real[k] = 1 - k / (harmonics + 1);      // (a sharp, rounded pulse)
    pulse.setPeriodicWave(ctx.createPeriodicWave(real, imag));
    pulse.frequency.value = 1;
    const depth = ctx.createGain();
    depth.gain.value = 0.18;
    pulse.connect(depth).connect(thump.gain);
    pulse.start();
    // ...and a low hum pulsed with them
    const hum = ctx.createOscillator();
    hum.frequency.value = 52;
    const humGain = ctx.createGain();
    humGain.gain.value = 0;
    hum.connect(humGain).connect(mix);
    const humDepth = ctx.createGain();
    humDepth.gain.value = 0.05;
    pulse.connect(humDepth).connect(humGain.gain);
    hum.start();

    // the tail rotor: a buzz
    const tail = ctx.createOscillator();
    tail.type = 'sawtooth';
    tail.frequency.value = 10;
    const tailLow = ctx.createBiquadFilter();
    tailLow.type = 'lowpass';
    tailLow.frequency.value = 500;
    const tailGain = ctx.createGain();
    tailGain.gain.value = 0;
    tail.connect(tailLow).connect(tailGain).connect(mix);
    tail.start();

    // the turbine: a whine and a hiss
    const whine = ctx.createOscillator();
    whine.frequency.value = 600;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0;
    whine.connect(whineGain).connect(mix);
    whine.start();
    const hissSource = ctx.createBufferSource();
    hissSource.buffer = whiteNoise;
    hissSource.loop = true;
    const hissBand = ctx.createBiquadFilter();
    hissBand.type = 'bandpass';
    hissBand.frequency.value = 4800;
    hissBand.Q.value = 1.2;
    const hiss = ctx.createGain();
    hiss.gain.value = 0;
    hissSource.connect(hissBand).connect(hiss).connect(mix);
    hissSource.start(0, Math.random() * 2);

    heliSound = { mix, muffle, pan, pulse, thump, hum, tail, tailGain, whine, whineGain, hiss };
}

// Every frame: spin 0 (stopped) .. 1 (full speed); how far away it is
// (metres); inside (you're in it); pan -1 left .. 1 right; load 0..1
// (climbing, speeding up: the blades bite harder and slap louder)
export function setHeliSound(spin: number, distance: number, inside: boolean, panning: number, load: number) {
    const h = heliSound;
    if (!context || !h) return;
    const s = clamp(spin, 0, 1);
    const near = inside ? 0.7 : Math.min(1, 40 / (distance + 15));
    glideTo(h.mix.gain, s > 0.01 ? near * (0.35 + 0.65 * s) : 0, 0.15);
    glideTo(h.muffle.frequency, inside ? 900 : clamp(9000 / (1 + distance / 120), 500, 9000), 0.2);
    glideTo(h.pan.pan, inside ? 0 : clamp(panning, -1, 1) * 0.7, 0.15);
    glideTo(h.pulse.frequency, Math.max(0.5, BLADE_RATE * s), 0.25);
    glideTo(h.thump.gain, (0.12 + 0.1 * load) * s, 0.15);
    glideTo(h.hum.frequency, 30 + 24 * s, 0.25);
    glideTo(h.tail.frequency, 12 + 58 * s, 0.25);
    glideTo(h.tailGain.gain, 0.05 * s * s, 0.2);
    glideTo(h.whine.frequency, 700 + 2300 * s, 0.4);
    glideTo(h.whineGain.gain, 0.012 + 0.018 * s, 0.3);
    glideTo(h.hiss.gain, 0.05 * s, 0.3);
}

// ---- Skiing events ----

// Rolling onto the edges at the start of a turn: a rising "shhhk"
// heard on the side of the turn, plus a spit of snow crystals
function edgeSet(side: number, strength: number, powder: number) {
    burst({
        volume: 0.3 * strength, seconds: 0.28, attack: 0.04,
        frequency: 600 - 300 * powder, sweepTo: 2600 - 1700 * powder,
        type: 'bandpass', q: 1.3, pan: side * 0.5
    });
    burst({ volume: 0.12 * strength, seconds: 0.12, frequency: 900, brown: true, pan: side * 0.3 });
    for (let i = 0; i < 8; i++) grain(0.07 * strength, powder, side * 0.5 + random(-0.3, 0.3), random(0, 0.15));
}

// A pole tip planted in the snow: a tiny tick and a crunch
function polePlant(side: number, powder: number) {
    burst({ volume: 0.09, seconds: 0.02, frequency: 3300, type: 'bandpass', q: 5, pan: side * 0.6 });
    burst({ volume: 0.12, seconds: 0.09, frequency: 1500 - 800 * powder, pan: side * 0.6, delay: 0.01 });
}

// A skating step (pushing with W at low speed): a short swish of the ski
// sliding out to the side, alternating left and right
function skateStep(side: number, powder: number) {
    burst({
        volume: 0.16, seconds: 0.3, attack: 0.05,
        frequency: 2400 - 1200 * powder, sweepTo: 900, type: 'bandpass', q: 0.9, pan: side * 0.45
    });
    polePlant(side, powder);
}

// A footstep (walking with the skis off). What it sounds like depends on
// what's underfoot:
//   - packed piste snow: a short, firm crunch
//   - powder: a soft, deep "whumpf" as the boot sinks in
//   - very cold snow (high up, at night): it squeaks
//   - no snow (a platform, a road, a station): the hard knock of a ski
//     boot on concrete
function footstep(side: number, loud: number, powder: number, cold: number, hard: boolean) {
    const pan = side * 0.15;
    if (hard) {
        thump(0.22 * loud, 140, 0.08, 0, pan);
        burst({ volume: 0.12 * loud, seconds: 0.035, frequency: 1700, type: 'bandpass', q: 2.5, pan, attack: 0.002 });
        burst({ volume: 0.05 * loud, seconds: 0.05, frequency: 3200, type: 'bandpass', q: 3, pan, delay: 0.04 });
        return;
    }
    // the boot landing: a soft thud, deeper in powder
    thump(0.16 * loud * (1 + powder), 90 - 30 * powder, 0.12 + 0.1 * powder, 0, pan);
    // the snow giving way: a crunch (a quick run of crystal clicks) that
    // gets softer and longer in powder
    burst({
        volume: 0.2 * loud, seconds: 0.12 + 0.18 * powder, attack: 0.01 + 0.03 * powder,
        frequency: 1900 - 1300 * powder, sweepTo: 900 - 500 * powder, type: 'bandpass', q: 1.1, pan
    });
    for (let i = 0; i < 10; i++) grain(0.07 * loud * (1 - 0.6 * powder), powder, pan + random(-0.15, 0.15), random(0, 0.11));
    if (powder > 0.3) burst({ volume: 0.14 * loud * powder, seconds: 0.35, frequency: 320, brown: true, attack: 0.04, pan });
    // the squeak of cold, dry snow
    if (cold > 0) {
        burst({ volume: 0.07 * loud * cold, seconds: 0.09, attack: 0.02, frequency: random(1900, 2600), sweepTo: random(1500, 2100), type: 'bandpass', q: 9, pan, delay: 0.03 });
    }
}

// Passing close to a tree: a "vvoom" that drops in pitch as it goes by
function treeWhoosh(side: number, strength: number) {
    burst({
        volume: 0.28 * strength, seconds: 0.45, attack: 0.12,
        frequency: 1500, sweepTo: 350, type: 'bandpass', q: 0.8, pan: side * 0.8, brown: false
    });
    burst({ volume: 0.15 * strength, seconds: 0.4, attack: 0.1, frequency: 250, brown: true, pan: side * 0.6 });
}

// ---------- EVERY FRAME ----------

// For testing: the current volume of each looping sound
export function audioLevels() {
    if (!context) return null;
    const loops = { windLeft, windRight, windRoar, whistle, flap, ambientLeft, glide, carveRip, carveBody, scrape, spray, grind, motor, rockScrape, rockRumble };
    return {
        state: context.state,
        ...Object.fromEntries(Object.entries(loops).map(([name, loop]) => [name, +loop.gain.gain.value.toFixed(3)])),
        heli: heliSound ? { mix: +heliSound.mix.gain.value.toFixed(3), blades: +heliSound.pulse.frequency.value.toFixed(1), muffle: Math.round(heliSound.muffle.frequency.value) } : null
    };
}

// What the player was doing last frame, to notice events
let wasAirborne = false;
let wasCrashed = false;
let wasRiding = false;
let wasOnCarpet = false;
let wasSkidding = false;
let lastSteering = 0;
let lastRotation = 0;
let liftDistance = 0;
let grainClock = 0;
let skateClock = 0;
let skateSide = 1;
let creakClock = 3;
let lastTree: object | null = null;
let treeCooldown = 0;

let lastFootstep = 0;

// Each wind "gust" wanders on its own, so left and right differ a little
const gusts = [0, 0, 0];
const gustTargets = [0, 0, 0];
let buffet = 0;          // random buffeting of the deep roar

const WEATHER_WIND = { clear: 0.025, cloudy: 0.05, snowing: 0.07, blizzard: 0.38 };
const WEATHER_HOWL = { clear: 0, cloudy: 0.006, snowing: 0.025, blizzard: 0.13 };
let weatherWind = WEATHER_WIND.clear;   // (the weather changes slowly: so does its wind)
let weatherHowl = 0;

// frame is null while the game is paused (menu open): everything goes quiet
export function updateAudio(dt: number, frame: PlayerFrame | null) {
    if (!context) return;

    glideTo(master.gain, frame ? settings.volume : 0, 0.12);
    if (!frame || dt <= 0) return;

    for (let i = 0; i < gusts.length; i++) {
        if (Math.random() < dt * 0.6) gustTargets[i] = Math.random();
        gusts[i] += (gustTargets[i] - gusts[i]) * Math.min(1, dt * 1.5);
    }
    buffet += (Math.random() - buffet) * Math.min(1, dt * 14);

    const speed = player.riding ? 0 : player.speed;
    const fast = Math.min(1.3, speed / 30);       // 0 standing, 1 at about 110 km/h
    const onSnow = !player.airborne && !player.riding && !player.onCarpet
        && player.sliding < 0 && player.crashTimer <= 0;
    const powder = onSnow ? offPisteAmount(player.x, player.z) : 0;
    // the snow today: ice rattles and scrapes bright and hard, slush is a
    // dull, wet hiss (snowConditions.ts)
    const snowNow = onSnow ? snowHere(player.x, player.z) : null;
    const ice = snowNow ? snowNow.ice : 0, wet = snowNow ? snowNow.wet : 0;
    // on rock the snow sounds give way to stone (0 snow .. 1 bare rock)
    const onGround = !player.airborne && !player.riding && !player.onCarpet && player.sliding < 0;
    const rocky = onGround ? clamp((player.onRock - 0.3) / 0.25, 0, 1) : 0;
    const snowy = 1 - rocky;
    const moving = Math.min(1, speed / 4);        // fades in from a standstill

    // ---- Turning ----
    // carvingLean is negative in left turns: -1 = hard left, +1 = hard right
    const lean = clamp(player.carvingLean / 30, -1, 1);
    const turning = Math.abs(lean);
    const skidding = onSnow && speed > 1 ? (frame.hockeyStopping ? 1 : frame.braking ? 0.6 : 0) : 0;

    // How fast the skier is spinning/flipping (whoosh in the air)
    const rotation = player.airRotation + player.flipRotation;
    const spinRate = player.airborne ? Math.abs(rotation - lastRotation) / dt : 0;
    lastRotation = rotation;
    const whoosh = Math.min(1, spinRate / 900);

    // ---- Wind ----
    // In a turn the air hits the outside of the body harder; spinning in the
    // air swings the wind around from ear to ear
    const air = player.airborne ? 1.2 : 1;
    const windBase = (0.42 * fast * fast * air + 0.22 * whoosh) * (player.tucking ? 0.85 : 1);
    const swing = player.airborne ? Math.sin(rotation * Math.PI / 180) * 0.5 : -lean * 0.35;
    glideTo(windLeft.gain.gain, windBase * (1 + swing) * (0.8 + 0.4 * gusts[0]));
    glideTo(windRight.gain.gain, windBase * (1 - swing) * (0.8 + 0.4 * gusts[1]));
    const windTone = 200 + 850 * fast + 600 * whoosh;
    glideTo(windLeft.filter.frequency, windTone * (0.9 + 0.2 * gusts[0]), 0.15);
    glideTo(windRight.filter.frequency, windTone * (0.9 + 0.2 * gusts[1]), 0.15);
    glideTo(windRoar.gain.gain, 0.5 * Math.max(0, fast - 0.35) ** 1.5 * (0.4 + 0.9 * buffet), 0.03);
    glideTo(whistle.gain.gain, 0.045 * Math.max(0, fast - 0.45) * (0.4 + 1.2 * gusts[2]), 0.25);
    glideTo(whistle.filter.frequency, 900 + 800 * fast + 500 * gusts[2] + 300 * turning, 0.3);

    // The baggy jacket flaps faster and louder the faster you go
    const flapping = Math.max(0, fast - 0.3) * (player.tucking ? 0.6 : 1) * (player.crashTimer > 0 ? 0 : 1);
    glideTo(flap.gain.gain, 0.32 * flapping * (0.6 + 0.6 * gusts[1]), 0.1);
    glideTo(flapFlutter.frequency, 6 + 14 * fast + 3 * buffet, 0.1);

    // The weather's own wind: it rises and falls with the weather (over a
    // minute or so), blows harder up high than down in the sheltered
    // valley, and a clear night is still. A storm howls over the ridges.
    const settle = Math.min(1, dt / 15);
    weatherWind += (WEATHER_WIND[settings.weather] - weatherWind) * settle;
    weatherHowl += (WEATHER_HOWL[settings.weather] - weatherHowl) * settle;
    const exposed = clamp((player.y - 1500) / 1500, 0.35, 1.4);
    const stillNight = settings.weather === 'clear' && sunAt(clockMinutes()).elevation < -4 ? 0.45 : 1;
    // (indoors, or down under the glacier, the wind is only a murmur)
    const sheltered = player.indoors ? 0.08 : 1;
    const wind = weatherWind * exposed * stillNight * sheltered;
    const blizzard = 1 + clamp((weatherHowl - 0.025) / 0.1, 0, 1);
    glideTo(ambientLeft.gain.gain, wind * (0.4 + gusts[1]), 0.4);
    glideTo(ambientRight.gain.gain, wind * (0.4 + gusts[2]), 0.4);
    glideTo(howl.gain.gain, weatherHowl * exposed * sheltered * (0.15 + 1.1 * gusts[0] * gusts[2]), 0.5);
    glideTo(howl.filter.frequency, 300 + 550 * gusts[0] + 150 * gusts[2], 0.6);
    glideTo(howl.pan.pan, (gusts[1] - gusts[2]) * 0.8, 0.6);
    glideTo(ambientLeft.filter.frequency, 220 + 450 * gusts[1] * blizzard, 0.4);
    glideTo(ambientRight.filter.frequency, 220 + 450 * gusts[2] * blizzard, 0.4);

    // ---- Skis on the snow ----
    // Gliding hiss: soft and deep in powder, bright and hard on the piste.
    // Quieter while carving or skidding (those sounds take over).
    glideTo(glide.gain.gain, onSnow ? snowy * (0.05 + 0.11 * fast) * moving * (1 + 0.6 * powder) * (1 - 0.5 * skidding) * (1 - 0.35 * turning) * (1 + 0.8 * ice - 0.25 * wet) : 0);
    glideTo(glide.filter.frequency, Math.max(500, 3200 - 2300 * powder + 1200 * fast + 1800 * ice - 1700 * wet), 0.2);

    // Carving: the edge "rips" through the snow. Harder turns sound higher
    // and louder, and it comes from the side you're turning to. At speed
    // the ski starts to chatter (the flutter speeds up).
    const carving = onSnow && skidding === 0 ? turning * moving * snowy : 0;

    // ---- On rock ----
    // Edges grinding and skittering over stone (rough and irregular), and
    // falling down the rocks: a heavy rumble, thuds and stones knocked loose
    const tumbling = player.tumbling && player.crashTimer > 0;
    const grit = 0.5 + Math.random();
    glideTo(rockScrape.gain.gain, rocky * moving * (tumbling ? 0.55 : 0.3 + 0.35 * fast) * grit, 0.02);
    glideTo(rockScrape.filter.frequency, (tumbling ? 380 : 520) + 45 * speed + 400 * turning, 0.05);
    glideTo(rockRumble.gain.gain, tumbling ? 0.7 * Math.min(1, speed / 5) : 0, 0.05);
    if (rocky > 0 && speed > 1) {
        rockClock += dt * rocky * (tumbling ? 9 : 3 + 10 * fast);
        while (rockClock > 1) {
            rockClock -= 1;
            // a stone clicking off the skis (sharp, mid-high, here or there)
            burst({ volume: random(0.06, 0.18), seconds: random(0.03, 0.08), frequency: random(1400, 3200), type: 'bandpass', q: 3, attack: 0.002, pan: random(-0.6, 0.6), delay: random(0, dt) });
            if (tumbling && Math.random() < 0.45) thump(random(0.35, 0.7), random(55, 90), 0.22, random(0, dt));
        }
    }
    glideTo(carveRip.gain.gain, carving * (0.22 + 0.45 * fast) * (1 - 0.75 * powder) * (1 + 0.6 * ice - 0.45 * wet), 0.06);
    glideTo(carveRip.filter.frequency, (700 + 900 * turning + 700 * fast) * (1 - 0.55 * powder) * (1 + 0.6 * ice - 0.45 * wet), 0.1);
    glideTo(carveRip.pan.pan, lean * 0.55, 0.1);
    // (on ice the edge chatters: it can't bite in)
    glideTo(carveFlutter.frequency, 14 + 30 * fast * turning + 26 * ice, 0.1);
    // The deep "pressure" of a hard, fast carve (and the soft surf of powder)
    glideTo(carveBody.gain.gain, carving * (0.35 * turning * fast + 0.25 * powder), 0.08);
    glideTo(carveBody.pan.pan, lean * 0.4, 0.1);

    // Skidding: a rough, chattering scrape, getting lower as you slow down,
    // with sprayed snow hissing on top
    const chatter = 0.55 + 0.9 * Math.random();
    glideTo(scrape.gain.gain, skidding * Math.min(1, speed / 6) * (0.3 + 0.3 * fast) * chatter * (1 + 0.9 * ice - 0.3 * wet), 0.015);
    glideTo(scrape.filter.frequency, (900 + 110 * speed) * (1 - 0.6 * powder) * (1 + 0.7 * ice - 0.5 * wet), 0.05);
    glideTo(scrape.pan.pan, -frame.steering * 0.4, 0.1);
    glideTo(spray.gain.gain, skidding * Math.min(1, speed / 8) * 0.12 * (1 - 0.6 * powder) * (1 - 0.7 * ice + 0.6 * wet), 0.05);

    // On ice: the edges clatter (sharp, high clicks as they skip over it)
    if (ice > 0.3 && speed > 4 && (carving > 0.1 || skidding > 0)) {
        iceClock += dt * ice * (10 + 30 * fast) * Math.max(carving, skidding);
        while (iceClock > 1) {
            iceClock -= 1;
            burst({ volume: random(0.05, 0.14) * ice, seconds: random(0.02, 0.05), frequency: random(2600, 4800), type: 'bandpass', q: 4, attack: 0.001, pan: lean * 0.5 + random(-0.2, 0.2), delay: random(0, dt) });
        }
    }

    // The bite of the edges at the start of a skid
    if (skidding > 0 && !wasSkidding) {
        const bite = Math.min(1, speed / 12);
        burst({ volume: 0.35 * bite, seconds: 0.18, frequency: 1800 - 900 * powder, pan: -frame.steering * 0.4 });
        for (let i = 0; i < 10; i++) grain(0.09 * bite, powder, random(-0.6, 0.6), random(0, 0.12));
    }

    // Snow crystals crackling under the skis: more of them the faster you
    // go, and many more while carving or skidding
    if (onSnow && speed > 0.5 && rocky < 1) {
        grainClock += dt * (6 + 30 * fast + 40 * carving + 60 * skidding) * (1 - 0.5 * powder) * snowy;
        while (grainClock > 1) {
            grainClock -= 1;
            const loud = 0.025 + 0.04 * fast + 0.05 * carving + 0.05 * skidding;
            grain(loud * random(0.3, 1), powder, lean * 0.4 + random(-0.35, 0.35), random(0, dt));
        }
    }

    // Starting a turn (or switching from one turn to the other): edge set
    // and, at moderate speed, a pole plant on the inside of the new turn
    const steering = frame.steering;
    if (onSnow && steering !== 0 && steering !== lastSteering && speed > 3 && skidding === 0) {
        const side = -steering;        // steering +1 = left = pan left (-)
        edgeSet(side, Math.min(1, 0.4 + speed / 20), powder);
        if (speed < 20 && Math.random() < 0.8) polePlant(side, powder);
    }
    lastSteering = steering;

    // Skating steps when pushing with W at low speed
    if (onSnow && player.tucking && speed < 6) {
        skateClock += dt;
        if (skateClock > 0.55) {
            skateClock = 0;
            skateSide = -skateSide;
            skateStep(skateSide, powder);
        }
    } else {
        skateClock = 0.45;   // the first step comes quickly
    }

    // Footsteps: a foot lands at the front of each stride (skier.ts),
    // a quarter of the way through each step
    const step = Math.floor((player.walkCycle - 0.25) * 2);
    if (player.onFoot && !player.riding && !player.airborne && step !== lastFootstep && Math.abs(player.walkSpeed) > 0.25) {
        const loud = Math.min(1.3, 0.55 + Math.abs(player.walkSpeed) / 5);     // (running: heavier steps)
        const hard = !!player.onDeck || !!noSnowAt(player.x, player.z);
        const deep = hard ? 0 : offPisteAmount(player.x, player.z);
        const night = sunAt(clockMinutes()).elevation < 0 ? 1 : 0;
        const cold = clamp((player.y - 2600) / 800, 0, 1) * 0.6 + night * 0.4;
        footstep(step % 2 ? 1 : -1, loud, deep, cold * (1 - deep), hard);
    }
    lastFootstep = step;

    // Trees whooshing past close by, on the side they pass
    treeCooldown -= dt;
    const tree = !player.riding && speed > 6 ? findTreeCollision(player.x, player.z, 3.2) : null;
    if (tree && tree !== lastTree && treeCooldown <= 0) {
        const h = player.heading * Math.PI / 180;
        const leftAmount = (tree.x - player.x) * Math.cos(h) - (tree.z - player.z) * Math.sin(h);
        const closeness = 1 - Math.min(1, Math.hypot(tree.x - player.x, tree.z - player.z) / 3.6);
        treeWhoosh(clamp(-leftAmount / 2, -1, 1), Math.min(1, speed / 20) * (0.4 + 0.6 * closeness));
        treeCooldown = 0.12;
    }
    lastTree = tree;

    // Rails and boxes
    const grinding = player.sliding >= 0 && !player.airborne;
    glideTo(grind.gain.gain, grinding ? 0.28 * Math.min(1, 0.3 + player.speed / 10) * (0.8 + 0.4 * Math.random()) : 0, 0.02);
    glideTo(grind.filter.frequency, 3000 + 1500 * Math.random(), 0.02);

    // Moving carpet motor
    glideTo(motor.gain.gain, player.onCarpet ? 0.35 : 0, 0.3);

    // ---- Events ----
    // Take-off: a puff of snow and a click as the skis unweight
    if (player.airborne && !wasAirborne && player.crashTimer <= 0) {
        burst({ volume: 0.18 + 0.12 * fast, seconds: 0.2, frequency: 2600 - 1500 * powder });
        burst({ volume: 0.05, seconds: 0.025, frequency: 2800, type: 'bandpass', q: 4 });
        for (let i = 0; i < 6; i++) grain(0.06, powder, random(-0.4, 0.4), random(0, 0.08));
    }

    // Landing: the skis slap down, a thud, a crunch of snow and the
    // boots clacking in the bindings. Harder landings are bigger.
    if (frame.landedThisFrame) {
        const impact = Math.max(0, (player.landingCompression - 0.04) / 0.025);   // m/s into the slope
        const hard = Math.min(1, 0.25 + impact / 10);
        burst({ volume: 0.3 * hard * (1 - 0.7 * powder), seconds: 0.04, frequency: 3500, type: 'highpass', attack: 0.002 });
        thump(0.55 * hard, 72);
        burst({ volume: 0.35 * hard, seconds: 0.25 + 0.25 * hard, frequency: 1500 - 900 * powder, delay: 0.01 });
        burst({ volume: 0.25 * powder * hard, seconds: 0.6, frequency: 400, brown: true, attack: 0.03 });
        burst({ volume: 0.06 * hard, seconds: 0.03, frequency: 2300, type: 'bandpass', q: 6, delay: 0.035 });
        for (let i = 0; i < 12; i++) grain(0.08 * hard, powder, random(-0.6, 0.6), random(0, 0.2));
    }

    // Crash (a bad landing or a tree): big thud, then tumbling in the snow
    // with the skis clattering
    const crashed = player.crashTimer > 0;
    // (losing it: the skis scrape and catch; the thud is when the body lands,
    // see falls.ts. Into a tree or on a sled: at once)
    const straightInto = crashed && !wasCrashed && (player.fallCause === 'hit' || player.sledding);
    if (crashed && !wasCrashed && !straightInto) {
        burst({ volume: 0.22, seconds: 0.28, frequency: 2600, sweepTo: 900, attack: 0.02 });
        burst({ volume: 0.1, seconds: 0.04, frequency: 1900, type: 'bandpass', q: 5, delay: 0.05, pan: -0.4 });
    }
    if (straightInto) {
        thump(0.8, 90, 0.18);
        burst({ volume: 0.35, seconds: 0.09, frequency: 1100, type: 'bandpass', q: 1.5 });
    }
    if (fall.impact > 0 || crashed && !wasCrashed && player.sledding) {
        const hard = player.sledding ? 1 : Math.min(1.25, 0.55 + 0.5 * fall.impact);
        thump(0.75 * hard, 65, 0.35);
        thump(0.4 * hard, 42, 0.5);
        burst({ volume: 0.45 * hard, seconds: 0.5, frequency: 1300 });
        burst({ volume: 0.3 * hard, seconds: 0.8, frequency: 420, brown: true, attack: 0.03 });
        for (let i = 0; i < 5; i++) {
            const t = 0.2 + i * random(0.12, 0.22);
            thump(0.3 / (i + 1), random(70, 110), 0.2, t, random(-0.4, 0.4));
            burst({ volume: 0.25 / (i * 0.5 + 1), seconds: 0.3, frequency: random(700, 1300), delay: t, pan: random(-0.5, 0.5) });
        }
        burst({ volume: 0.1, seconds: 0.04, frequency: 1900, type: 'bandpass', q: 5, delay: 0.35, pan: -0.4 });
        burst({ volume: 0.08, seconds: 0.04, frequency: 2100, type: 'bandpass', q: 5, delay: 0.62, pan: 0.4 });
    }

    // Chairlift: the chair bumps when it picks you up, the rollers on each
    // tower go "ka-chunk" as the chair passes over them, and the chair
    // creaks now and then as it swings
    if (player.riding && !wasRiding) {
        thump(0.35, 110, 0.2);
        burst({ volume: 0.12, seconds: 0.08, frequency: 1800, type: 'bandpass' });
        liftDistance = 0;
    }
    // (not in a taxi: no chair to creak)
    if (player.riding && player.chairWait <= 0 && !player.inTaxi) {
        liftDistance += player.speed * dt;
        if (liftDistance > 105) {
            liftDistance = 0;
            for (let i = 0; i < 4; i++) {
                thump(0.12, 140, 0.12, i * 0.13);
                burst({ volume: 0.06, seconds: 0.06, frequency: 2500, type: 'bandpass', delay: i * 0.13 });
            }
        }
        creakClock -= dt;
        if (creakClock <= 0) {
            creakClock = random(3, 8);
            burst({ volume: 0.05, seconds: 0.5, attack: 0.15, frequency: 420, sweepTo: 330, type: 'bandpass', q: 14, pan: random(-0.3, 0.3) });
        }
    }
    // Stepping onto or off the carpet
    if (player.onCarpet !== wasOnCarpet) thump(0.2, 120, 0.15);

    wasAirborne = player.airborne;
    wasCrashed = crashed;
    wasRiding = player.riding;
    wasOnCarpet = player.onCarpet;
    wasSkidding = skidding > 0;
}
