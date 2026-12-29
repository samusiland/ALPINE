// --------------------------------------------------
// BACKGROUND MUSIC
//
// A playlist of chill ski music. The tracks are composed by the game
// itself while you play ("generative" music): soft electric piano
// chords, a warm pad, a round bass, a laid-back beat with a little
// swing, a few melody notes and some vinyl crackle. Every track has its
// own key, tempo, chords and groove, so the playlist changes mood.
//
// Your own songs: put music files you are allowed to use (e.g.
// royalty-free tracks) in the folder src/music/ (.mp3, .ogg, .m4a or
// .wav). They join the playlist automatically.
//
// The volume is "Music volume" in the pause menu (ESC); "Next song"
// skips to the next track.
// --------------------------------------------------

import { settings } from './settings';

// ---------- THE PLAYLIST ----------

type Quality = 'maj7' | 'maj9' | 'm7' | 'm9' | 'dom9' | 'sus' | 'add9';

const INTERVALS: Record<Quality, number[]> = {
    maj7: [0, 4, 7, 11],
    maj9: [0, 4, 7, 11, 14],
    m7: [0, 3, 7, 10],
    m9: [0, 3, 7, 10, 14],
    dom9: [0, 4, 7, 10, 14],
    sus: [0, 5, 7, 10, 14],
    add9: [0, 4, 7, 14]
};

interface Song {
    name: string;
    bpm: number;
    key: number;                    // MIDI note of the key's root (e.g. 50 = D)
    chords: [number, Quality][];    // [semitones above the key, quality]
    barsPerChord: number;
    swing: number;                  // 0 = straight, 0.2 = lazy
    kick: number[];                 // 16th steps in a bar
    snare: number[];
    hats: number;                   // 2 = 8th notes, 1 = 16ths
    stabs: number[];                // steps where the piano plays the chord
    melody: number;                 // how busy the melody is (0 = none)
    brightness: number;             // filter opening (Hz)
}

const SONGS: Song[] = [
    {
        name: 'First Chair', bpm: 78, key: 50,
        chords: [[0, 'maj9'], [9, 'm9'], [5, 'maj7'], [7, 'sus']], barsPerChord: 2, swing: 0.16,
        kick: [0, 10], snare: [4, 12], hats: 2, stabs: [0, 7], melody: 0.35, brightness: 2400
    },
    {
        name: 'Corduroy Morning', bpm: 84, key: 53,
        chords: [[2, 'm9'], [7, 'dom9'], [0, 'maj9'], [9, 'm7']], barsPerChord: 1, swing: 0.2,
        kick: [0, 7, 10], snare: [4, 12], hats: 2, stabs: [0, 6, 11], melody: 0.45, brightness: 2800
    },
    {
        name: 'Above the Clouds', bpm: 70, key: 48,
        chords: [[0, 'add9'], [4, 'm7'], [9, 'm9'], [5, 'maj9']], barsPerChord: 2, swing: 0.1,
        kick: [0, 8], snare: [8], hats: 2, stabs: [0], melody: 0.25, brightness: 2000
    },
    {
        name: 'Après', bpm: 88, key: 55,
        chords: [[0, 'maj7'], [5, 'maj9'], [2, 'm9'], [7, 'dom9']], barsPerChord: 1, swing: 0.22,
        kick: [0, 3, 10], snare: [4, 12], hats: 1, stabs: [0, 3, 8, 14], melody: 0.5, brightness: 3200
    },
    {
        name: 'Powder Day', bpm: 80, key: 52,
        chords: [[9, 'm9'], [5, 'maj7'], [0, 'add9'], [7, 'sus']], barsPerChord: 2, swing: 0.18,
        kick: [0, 10, 13], snare: [4, 12], hats: 2, stabs: [0, 10], melody: 0.4, brightness: 2600
    },
    {
        name: 'Last Lift Down', bpm: 74, key: 51,
        chords: [[0, 'm9'], [8, 'maj7'], [3, 'maj9'], [10, 'dom9']], barsPerChord: 2, swing: 0.14,
        kick: [0, 9], snare: [4, 12], hats: 2, stabs: [0, 7], melody: 0.3, brightness: 2200
    }
];

// Each generated song: 4 intro bars, 24 with the beat, 8 quiet ones,
// 24 with the beat again, 4 outro bars
const INTRO = 4, FIRST = 24, BREAK = 8, SECOND = 24, OUTRO = 4;
const SONG_BARS = INTRO + FIRST + BREAK + SECOND + OUTRO;

// Your own music files (src/music/...)
const FILES = import.meta.glob('./music/*.{mp3,ogg,m4a,wav}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

type Entry = { kind: 'song'; song: Song } | { kind: 'file'; url: string; name: string };

function makePlaylist(): Entry[] {
    const list: Entry[] = SONGS.map(song => ({ kind: 'song', song }));
    for (const [path, url] of Object.entries(FILES)) {
        const name = path.split('/').pop()!.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
        list.push({ kind: 'file', url, name });
    }
    // shuffled, so every session starts differently
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
}

// ---------- SOUND ----------

let ctx: AudioContext | null = null;
let musicGain: GainNode;            // the music volume
let dry: GainNode;                  // instruments go here...
let wet: GainNode;                  // ...and some into the reverb
let keysBus: AudioNode;             // the electric piano (gently swaying left/right)
let drumBus: AudioNode;             // the drums (through a dull filter)
let wobble: AudioNode;              // the tape's slow pitch drift
let noise: AudioBuffer;

const midiToHz = (note: number) => 440 * Math.pow(2, (note - 69) / 12);

function makeNoise(seconds: number): AudioBuffer {
    const buffer = ctx!.createBuffer(1, ctx!.sampleRate * seconds, ctx!.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
}

// A room's echo, made from noise that dies away
function makeReverb(seconds: number): AudioBuffer {
    const rate = ctx!.sampleRate;
    const buffer = ctx!.createBuffer(2, rate * seconds, rate);
    for (let c = 0; c < 2; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
    }
    return buffer;
}

// Vinyl crackle: soft hiss and the odd click, looping quietly
function startCrackle() {
    const rate = ctx!.sampleRate;
    const buffer = ctx!.createBuffer(1, rate * 4, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * 0.012 + (Math.random() < 0.0004 ? (Math.random() * 2 - 1) * 0.5 : 0);
    }
    const source = ctx!.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx!.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 3000;
    filter.Q.value = 0.5;
    const gain = ctx!.createGain();
    gain.gain.value = 0.22;
    source.connect(filter).connect(gain).connect(musicGain);
    source.start();
}

function envelope(gain: GainNode, time: number, peak: number, attack: number, release: number, hold = 0) {
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(peak, time + attack);
    if (hold > 0) gain.gain.setValueAtTime(peak, time + attack + hold);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + attack + hold + release);
}

// An oscillator that drifts in pitch with all the others (the slow
// "wow" of an old cassette, which makes it sound warm, not digital)
function oscillator(type: OscillatorType, hz: number, detune = 0): OscillatorNode {
    const osc = ctx!.createOscillator();
    osc.type = type;
    osc.frequency.value = hz;
    osc.detune.value = detune;
    wobble.connect(osc.detune);
    return osc;
}

// Electric piano (like a Rhodes), made by "FM": a second tone wobbles
// the first one's pitch very fast. Struck hard, that wobble is strong
// and the note has a warm bark; it fades quickly into a soft, round
// tone that rings on. (No bright bell: that's what sounded like a
// xylophone.)
function keys(time: number, note: number, velocity: number, length: number, brightness: number) {
    const c = ctx!;
    const f = midiToHz(note);
    const carrier = oscillator('sine', f);
    const modulator = oscillator('sine', f);
    const depth = c.createGain();
    depth.gain.setValueAtTime(f * (0.5 + velocity * 0.9), time);
    depth.gain.setTargetAtTime(f * 0.08, time, 0.18);
    modulator.connect(depth).connect(carrier.frequency);

    const amp = c.createGain();
    const peak = 0.075 * velocity;
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.linearRampToValueAtTime(peak, time + 0.008);
    amp.gain.setTargetAtTime(peak * 0.3, time + 0.008, 1.1);      // rings on, slowly fading
    amp.gain.setTargetAtTime(0.0001, time + length, 0.22);        // let go of the key
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = Math.min(brightness, 2200);
    filter.Q.value = 0.4;
    carrier.connect(amp).connect(filter).connect(keysBus);
    const stop = time + length + 1.5;
    carrier.start(time); modulator.start(time);
    carrier.stop(stop); modulator.stop(stop);
}

// A soft, wide pad under everything: it swells in slowly
function pad(time: number, notes: number[], length: number) {
    const c = ctx!;
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 650; filter.Q.value = 0.3;
    const gain = c.createGain();
    const swell = Math.min(2.5, length * 0.4);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.035, time + swell);
    gain.gain.setValueAtTime(0.035, time + Math.max(swell, length - 0.3));
    gain.gain.linearRampToValueAtTime(0.0001, time + length + 1.5);
    filter.connect(gain);
    gain.connect(dry);
    gain.connect(wet);
    for (const note of notes) {
        for (const detune of [-8, 8]) {
            const osc = oscillator('sawtooth', midiToHz(note), detune);
            const level = c.createGain(); level.gain.value = 0.12;
            osc.connect(level).connect(filter);
            osc.start(time); osc.stop(time + length + 1.6);
        }
    }
}

// A round, warm bass (mostly the low sine you feel more than hear)
function bass(time: number, note: number, length: number) {
    const c = ctx!;
    const osc = oscillator('triangle', midiToHz(note));
    const sub = oscillator('sine', midiToHz(note - 12));
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 320;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.2, time + 0.025);
    gain.gain.setTargetAtTime(0.14, time + 0.025, 0.3);
    gain.gain.setTargetAtTime(0.0001, time + length, 0.08);
    osc.connect(filter); sub.connect(filter);
    filter.connect(gain).connect(dry);
    osc.start(time); sub.start(time);
    osc.stop(time + length + 0.5); sub.stop(time + length + 0.5);
}

// ---------- DRUMS (all through one dull filter: an old sampler) ----------

function kick(time: number) {
    const c = ctx!;
    const osc = c.createOscillator(); osc.type = 'sine';
    osc.frequency.setValueAtTime(140, time);
    osc.frequency.exponentialRampToValueAtTime(48, time + 0.09);
    const gain = c.createGain(); envelope(gain, time, 0.6, 0.002, 0.42);
    osc.connect(gain).connect(drumBus);
    osc.start(time); osc.stop(time + 0.5);
    // the beater's soft click
    const click = c.createBufferSource(); click.buffer = noise;
    const clickFilter = c.createBiquadFilter(); clickFilter.type = 'lowpass'; clickFilter.frequency.value = 1500;
    const clickGain = c.createGain(); envelope(clickGain, time, 0.08, 0.001, 0.02);
    click.connect(clickFilter).connect(clickGain).connect(drumBus);
    click.start(time, Math.random()); click.stop(time + 0.04);
}

function snare(time: number, velocity: number) {
    const c = ctx!;
    const source = c.createBufferSource(); source.buffer = noise;
    const filter = c.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = 1500; filter.Q.value = 0.6;
    const gain = c.createGain(); envelope(gain, time, 0.13 * velocity, 0.003, 0.2);
    source.connect(filter).connect(gain);
    gain.connect(drumBus); gain.connect(wet);
    source.start(time, Math.random()); source.stop(time + 0.3);
    const body = c.createOscillator(); body.type = 'sine';
    body.frequency.setValueAtTime(210, time);
    body.frequency.exponentialRampToValueAtTime(160, time + 0.08);
    const bodyGain = c.createGain(); envelope(bodyGain, time, 0.09 * velocity, 0.002, 0.1);
    body.connect(bodyGain).connect(drumBus);
    body.start(time); body.stop(time + 0.16);
}

function hat(time: number, velocity: number, open = false) {
    const c = ctx!;
    const source = c.createBufferSource(); source.buffer = noise;
    const filter = c.createBiquadFilter(); filter.type = 'highpass'; filter.frequency.value = 6000;
    const gain = c.createGain(); envelope(gain, time, 0.045 * velocity, 0.002, open ? 0.25 : 0.045);
    source.connect(filter).connect(gain).connect(drumBus);
    source.start(time, Math.random() * 2); source.stop(time + (open ? 0.3 : 0.08));
}

// The melody: a soft, warm synth (two slightly out-of-tune tones through
// a dull filter) that slides in gently, with vibrato that comes in late
function lead(time: number, note: number, length: number) {
    const c = ctx!;
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = 0.6;
    filter.frequency.setValueAtTime(600, time);
    filter.frequency.linearRampToValueAtTime(1300, time + 0.12);
    filter.frequency.setTargetAtTime(900, time + 0.12, 0.4);
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.04, time + 0.07);
    gain.gain.setTargetAtTime(0.03, time + 0.07, 0.5);
    gain.gain.setTargetAtTime(0.0001, time + length, 0.15);
    filter.connect(gain);
    gain.connect(dry); gain.connect(wet);

    const vibrato = c.createOscillator(); vibrato.frequency.value = 4.8;
    const depth = c.createGain();
    depth.gain.setValueAtTime(0, time);
    depth.gain.linearRampToValueAtTime(9, time + Math.min(0.6, length));
    vibrato.connect(depth);
    const stop = time + length + 0.8;
    for (const [type, detune] of [['sawtooth', -5], ['triangle', 5]] as [OscillatorType, number][]) {
        const osc = oscillator(type, midiToHz(note), detune);
        depth.connect(osc.detune);
        osc.connect(filter);
        osc.start(time); osc.stop(stop);
    }
    vibrato.start(time); vibrato.stop(stop);
}

// ---------- PLAYING A GENERATED SONG ----------

class SongPlayer {
    private step = 0;               // 16th notes since the start
    private nextTime: number;
    private melodySeed = Math.random() * 1000;
    private lastNote = 67;
    readonly song: Song;
    finished = false;

    constructor(song: Song, start: number) {
        this.song = song;
        this.nextTime = start;
    }

    private random(n: number): number {
        const v = Math.sin(n * 12.9898 + this.melodySeed) * 43758.5453;
        return v - Math.floor(v);
    }

    // Schedule all the notes that start before `until` (seconds)
    schedule(until: number) {
        const song = this.song;
        const stepLength = 60 / song.bpm / 4;
        while (this.nextTime < until && !this.finished) {
            const bar = Math.floor(this.step / 16), s = this.step % 16;
            if (bar >= SONG_BARS) { this.finished = true; break; }
            // (the off-beat 16ths come a little late: swing)
            const time = this.nextTime + (s % 2 === 1 ? song.swing * stepLength : 0);
            this.playStep(bar, s, time, stepLength);
            this.nextTime += stepLength;
            this.step++;
        }
    }

    // When the song will have ended
    get endTime(): number {
        const stepLength = 60 / this.song.bpm / 4;
        return this.nextTime + (SONG_BARS * 16 - this.step) * stepLength + 2;
    }

    private playStep(bar: number, s: number, time: number, stepLength: number) {
        const song = this.song;
        const chordIndex = Math.floor(bar / song.barsPerChord) % song.chords.length;
        const [degree, quality] = song.chords[chordIndex];
        const root = song.key + degree;
        const intervals = INTERVALS[quality];
        const chordBars = song.barsPerChord;

        const beat = (bar >= INTRO && bar < INTRO + FIRST) || (bar >= INTRO + FIRST + BREAK && bar < SONG_BARS - OUTRO);
        const outro = bar >= SONG_BARS - OUTRO;
        const fade = outro ? 1 - (bar - (SONG_BARS - OUTRO)) / OUTRO : 1;

        // pad: on every chord change
        if (s === 0 && bar % chordBars === 0) {
            pad(time, [root - 12 + intervals[0], root - 12 + intervals[2], root + intervals[1]], chordBars * 16 * stepLength);
        }
        // electric piano chords (the root left out: airier), held until
        // the next time they are played; the notes rolled a touch, like
        // a real hand
        if (song.stabs.includes(s) && !(outro && bar === SONG_BARS - 1)) {
            const notes = intervals.slice(1).map(i => root + i);
            const at = song.stabs.indexOf(s);
            const next = at + 1 < song.stabs.length ? song.stabs[at + 1] : 16 + song.stabs[0];
            const held = (next - s) * stepLength * 0.95;
            const velocity = (s === 0 ? 0.9 : 0.6) * fade * (0.85 + this.random(bar * 16 + s) * 0.3);
            notes.forEach((note, k) => keys(time + k * 0.018, note, velocity, held, song.brightness));
        }
        if (beat) {
            if (song.kick.includes(s)) kick(time);
            if (song.snare.includes(s)) snare(time, 1);
            else if (s % 4 === 3 && this.random(bar * 31 + s) < 0.15) snare(time, 0.35);   // ghost note
            if (s % song.hats === 0) hat(time, s % 4 === 0 ? 1 : 0.55 + this.random(bar * 7 + s) * 0.3);
            // bass: the root on the one, an answer later in the bar
            if (s === 0) bass(time, root - 24, stepLength * 6);
            if (s === 10 && this.random(bar) < 0.7) bass(time, root - 24 + (this.random(bar + 3) < 0.5 ? 7 : 12), stepLength * 3);
        }
        if (beat && s === 14 && bar % 4 === 3) hat(time, 0.8, true);   // an open hat to round off 4 bars
        // melody: phrases of 4 bars, made of the chord's own notes, that
        // come back every 8 bars (so you can hum along)
        if (s === 0 && (bar - INTRO) % 4 === 0) this.lastNote = 67;      // each phrase starts from the same place
        if (song.melody > 0 && beat && bar >= INTRO + 8 && s % 2 === 0) {
            const phrase = Math.floor((bar - INTRO) / 4) % 2;     // A, B, A, B...
            const place = ((bar - INTRO) % 4) * 16 + s;           // where in the phrase
            const chance = song.melody * (s % 8 === 0 ? 1 : s % 4 === 0 ? 0.5 : 0.22);
            if (this.random(phrase * 977 + place) < chance && place < 56) {
                // a chord note, near the last one (melodies mostly step)
                let best = this.lastNote, bestScore = Infinity;
                for (const i of intervals) {
                    for (let note = (root + i) % 12; note <= 76; note += 12) {
                        if (note < 60) continue;          // (from middle C up)
                        const score = Math.abs(note - this.lastNote) + this.random(phrase * 31 + place + note) * 5;
                        if (score < bestScore) { best = note; bestScore = score; }
                    }
                }
                this.lastNote = best;
                const length = stepLength * (s % 8 === 0 ? 4 + Math.floor(this.random(place + 7) * 4) : 2 + Math.floor(this.random(place + 3) * 2));
                lead(time, best, length);
            }
        }
    }
}

// ---------- THE PLAYER ----------

const playlist = makePlaylist();
let index = -1;
let songPlayer: SongPlayer | null = null;
let fileAudio: HTMLAudioElement | null = null;
let fileSource: MediaElementAudioSourceNode | null = null;
let songEnd = 0;
let nowPlaying: HTMLDivElement | null = null;
let nowPlayingTimer = 0;

function showNowPlaying(name: string) {
    if (!nowPlaying) {
        nowPlaying = document.createElement('div');
        nowPlaying.className = 'now-playing';
        document.body.appendChild(nowPlaying);
    }
    nowPlaying.textContent = `♪  ${name}`;
    nowPlaying.classList.add('visible');
    window.clearTimeout(nowPlayingTimer);
    nowPlayingTimer = window.setTimeout(() => nowPlaying?.classList.remove('visible'), 5000);
}

function stopCurrent() {
    songPlayer = null;
    if (fileAudio) {
        fileAudio.pause();
        fileSource?.disconnect();
        fileAudio = null;
        fileSource = null;
    }
}

function playNext() {
    stopCurrent();
    index = (index + 1) % playlist.length;
    const entry = playlist[index];
    const start = ctx!.currentTime + 0.3;
    if (entry.kind === 'song') {
        songPlayer = new SongPlayer(entry.song, start);
        songEnd = songPlayer.endTime;
        showNowPlaying(entry.song.name);
    } else {
        fileAudio = new Audio(entry.url);
        fileSource = ctx!.createMediaElementSource(fileAudio);
        fileSource.connect(musicGain);
        fileAudio.addEventListener('ended', playNext, { once: true });
        void fileAudio.play();
        songEnd = Infinity;
        showNowPlaying(entry.name);
    }
}

// Skip to the next track (the "Next song" button in the menu)
export function nextSong() {
    if (!ctx) return;
    // (a quick fade so the old song doesn't stop with a click)
    const now = ctx.currentTime;
    musicGain.gain.cancelScheduledValues(now);
    musicGain.gain.setValueAtTime(musicGain.gain.value, now);
    musicGain.gain.linearRampToValueAtTime(0, now + 0.25);
    window.setTimeout(() => {
        // a new output for the new song (notes of the old one already
        // scheduled fade out with the old output)
        connectOutput();
        playNext();
    }, 300);
}

function connectOutput() {
    const c = ctx!;
    const old = musicGain;
    musicGain = c.createGain();
    musicGain.gain.value = 0;
    musicGain.connect(c.destination);
    // instruments → dry + reverb → music volume
    dry = c.createGain();
    dry.gain.value = 0.9;
    wet = c.createGain();
    wet.gain.value = 0.35;
    const reverb = c.createConvolver();
    reverb.buffer = makeReverb(2.8);
    const compressor = c.createDynamicsCompressor();
    compressor.threshold.value = -20;
    compressor.ratio.value = 3;
    dry.connect(compressor);
    wet.connect(reverb).connect(compressor);
    // the electric piano sways slowly from side to side (its tremolo)
    const sway = c.createStereoPanner();
    const swayLfo = c.createOscillator(); swayLfo.frequency.value = 2.2;
    const swayDepth = c.createGain(); swayDepth.gain.value = 0.35;
    swayLfo.connect(swayDepth).connect(sway.pan);
    swayLfo.start();
    sway.connect(dry);
    const keysWet = c.createGain(); keysWet.gain.value = 0.8;
    sway.connect(keysWet).connect(wet);
    keysBus = sway;
    // drums: dull and a little soft, like an old sampler
    const dull = c.createBiquadFilter(); dull.type = 'lowpass'; dull.frequency.value = 5200; dull.Q.value = 0.3;
    dull.connect(dry);
    drumBus = dull;
    // the tape drift: a slow wander of a few cents
    const drift = c.createOscillator(); drift.frequency.value = 0.35;
    const driftDepth = c.createGain(); driftDepth.gain.value = 6;
    drift.connect(driftDepth);
    drift.start();
    wobble = driftDepth;
    compressor.connect(musicGain);
    if (old) window.setTimeout(() => old.disconnect(), 2000);
    startCrackle();
}

function tick() {
    if (!ctx) return;
    // follow the volume slider (and fade in at the start)
    const volume = settings.musicVolume * 0.5;
    const now = ctx.currentTime;
    musicGain.gain.setTargetAtTime(volume, now, 0.4);
    if (fileAudio) fileAudio.volume = 1;

    if (settings.musicVolume <= 0) return;
    if (songPlayer) songPlayer.schedule(now + 0.3);
    if (now > songEnd) playNext();
}

// The music starts with the first key press or click (browsers only
// allow sound after you have done something on the page)
function start() {
    if (ctx) {
        if (ctx.state === 'suspended') void ctx.resume();
        return;
    }
    ctx = new AudioContext();
    noise = makeNoise(3);
    connectOutput();
    playNext();
    window.setInterval(tick, 50);
}

// (the first time a moment later: the game's own sounds start with the same
// key press, and both at once made the picture stop)
let starting = false;
function startSoon() {
    if (ctx) { start(); return; }
    if (starting) return;
    starting = true;
    window.setTimeout(start, 150);
}

window.addEventListener('pointerdown', startSoon);
window.addEventListener('keydown', startSoon);
