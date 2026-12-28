import { burst, soundOutput, soundSystem, thump } from '../audio';

// --------------------------------------------------
// THE SOUNDS OF ICE FISHING (iceFishing.ts)
// Made from filtered noise and short notes, like all the game's sounds
// (audio.ts):
//  - the drill rasping through the ice, louder on each push of the
//    crank, duller the deeper it gets, and the lake gulping up the hole
//    when it's through
//  - the bait's plip, and the reel ticking as the line runs down
//  - while you wait: a tick when a fish noses the bait and, now and
//    then, the lake's ice booming and singing far off, as it does in the cold
//  - THE BITE: a splash in the hole and a jerk on the reel (so you hear
//    it even when you're looking at the mountains)
//  - reeling: the reel's clicks, in time with its crank; the drag
//    buzzing when the fish runs; the line singing when it's about to snap
//  - the catch: a splash, its tail slapping on the ice, and a plop when
//    a small one goes back
// --------------------------------------------------

const random = (min: number, max: number) => min + Math.random() * (max - min);

// A short note that slides from one pitch to another and dies away
function note(volume: number, from: number, to: number, seconds: number, delay = 0, pan = 0, type: OscillatorType = 'sine') {
    const ctx = soundSystem();
    if (!ctx || volume < 0.001) return;
    const start = ctx.currentTime + delay;
    const tone = ctx.createOscillator();
    tone.type = type;
    tone.frequency.setValueAtTime(from, start);
    tone.frequency.exponentialRampToValueAtTime(to, start + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + Math.min(0.006, seconds / 4));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    const side = ctx.createStereoPanner();
    side.pan.value = pan;
    tone.connect(gain).connect(side).connect(soundOutput());
    tone.start(start);
    tone.stop(start + seconds + 0.02);
}

// Bubbles coming up: round little notes that rise as they reach the top
function bubbles(count: number, volume: number, over: number, pan = 0, low = 380, high = 1100) {
    for (let k = 0; k < count; k++) {
        const pitch = random(low, high);
        note(volume * random(0.5, 1), pitch, pitch * random(1.4, 2), random(0.05, 0.12), random(0, over), pan + random(-0.1, 0.1));
    }
}

// Water thrown up and falling back (size: 0.3 a flick of a tail, 1 a big fish)
function splash(size: number, pan = 0) {
    const deep = 1 / (0.7 + 0.5 * size);
    burst({ volume: 0.34 * size, seconds: 0.2 + 0.1 * size, frequency: 5200 * deep, sweepTo: 900 * deep, attack: 0.004, pan });
    burst({ volume: 0.3 * size, seconds: 0.4 + 0.25 * size, frequency: 1500 * deep, sweepTo: 480 * deep, type: 'bandpass', q: 0.8, attack: 0.03, delay: 0.03, pan });
    thump(0.2 * size, 150 * deep, 0.18, 0, pan);
    // the drops, pattering back on the water and the ice
    for (let k = 0; k < 6 + 8 * size; k++) {
        burst({ volume: 0.05 * random(0.4, 1) * Math.min(1, 0.5 + size), seconds: 0.03, frequency: random(2600, 6000), type: 'bandpass', q: 2.5, delay: random(0.14, 0.45 + 0.4 * size), pan: pan + random(-0.25, 0.25) });
    }
    bubbles(Math.round(3 + 4 * size), 0.05 + 0.05 * size, 0.6, pan, 320 * deep, 900 * deep);
}

// One click of the reel
function click(volume: number, delay = 0, pitch = 3900) {
    burst({ volume, seconds: 0.014, frequency: pitch * random(0.94, 1.06), type: 'bandpass', q: 3, attack: 0.001, delay, pan: 0.12 });
}

const CLICKS_A_TURN = 9;        // the reel's ratchet
const RASP = 0.034;             // seconds between the drill's scrapes

export class FishingSounds {
    private raspClock = 0;
    private lastCrank = 0;
    private clicks = 0;
    private dragClock = 0;
    private iceAt = 0;
    private sloshAt = 0;
    private lastSwing = 0;
    // the line singing under strain
    private strain: { tone: OscillatorNode; gain: GainNode } | null = null;

    // Drilling: `turn` = the crank's angle (degrees), `deep` 0..1 through the ice
    drill(dt: number, turn: number, deep: number) {
        this.raspClock -= dt;
        if (this.raspClock > 0) return;
        this.raspClock = RASP;
        const push = 0.5 - 0.5 * Math.sin(turn * Math.PI / 180);      // (each time the arm pushes round)
        const loud = 0.3 + 0.7 * push;
        burst({ volume: 0.15 * loud, seconds: 0.075, frequency: (2500 - 1300 * deep) * random(0.9, 1.1), type: 'bandpass', q: 0.9, attack: 0.012 });
        burst({ volume: 0.2 * loud, seconds: 0.08, frequency: 420 - 160 * deep, brown: true, attack: 0.015 });
        if (Math.random() < 0.12 * loud) burst({ volume: 0.16, seconds: 0.03, frequency: random(2800, 4600), type: 'bandpass', q: 1.6 });   // a chip breaking off
    }

    // Through: the drill drops the last bit and the lake wells up the hole
    through() {
        thump(0.28, 120, 0.22);
        burst({ volume: 0.22, seconds: 0.5, frequency: 900, sweepTo: 260, attack: 0.05, delay: 0.05 });
        bubbles(7, 0.1, 0.7, 0, 180, 480);
    }

    // The drill out of the hole and stuck in the snow, you sat down on the bucket
    sitDown() {
        burst({ volume: 0.16, seconds: 0.4, frequency: 1500, sweepTo: 500, attack: 0.06 });
        burst({ volume: 0.14, seconds: 0.12, frequency: 1000, delay: 0.3, pan: -0.4 });
        thump(0.14, 170, 0.12, 0.42);
    }

    // The bait into the water (`after` a moment), and the line running
    // down to the bottom
    lineDown(depth: number, after: number) {
        note(0.12, 620, 1250, 0.07, after);
        burst({ volume: 0.12, seconds: 0.06, frequency: 3200, type: 'bandpass', q: 1, delay: after });
        const seconds = Math.min(2.4, 0.5 + depth * 0.14);
        for (let t = 0; t < seconds; t += 0.05 + 0.05 * (t / seconds)) click(0.07, after + 0.1 + t, 3300);
        this.iceAt = random(5, 14);
    }

    // Waiting (`time`: seconds so far)
    wait(time: number) {
        if (time < this.iceAt) return;
        this.iceAt = time + random(9, 24);
        // A crack runs through the ice of the whole lake: its high notes
        // reach you first, then the low ones, and a deep boom
        const far = random(0.45, 1), pan = random(-0.8, 0.8);
        const high = random(1100, 2000), low = random(95, 150), seconds = random(0.45, 0.8);
        note(0.05 * far, high, low, seconds, 0, pan);
        note(0.03 * far, high * 0.93, low * 1.04, seconds * 1.25, 0.09, pan * 0.6);
        thump(0.16 * far, random(52, 70), 1.2, 0.06, pan);
        burst({ volume: 0.14 * far, seconds: 1.1, frequency: 150, brown: true, attack: 0.08, delay: 0.05, pan });
    }

    // A fish nosing the bait
    nibble() {
        click(0.2, 0, 2300);
        note(0.05, 190, 150, 0.09);                     // (the rod's tip nodding)
        if (Math.random() < 0.6) bubbles(1, 0.06, 0.12);
    }

    bite() {
        splash(1.1);
        for (let k = 0; k < 9; k++) click(0.16, 0.02 + k * 0.02);
        this.sloshAt = 0;
    }

    // Too late: it's off with the bait
    gone() {
        splash(0.3);
        bubbles(4, 0.05, 0.5);
    }

    // The rod swept up, the line pulled tight
    strike() {
        burst({ volume: 0.2, seconds: 0.2, frequency: 450, sweepTo: 2400, type: 'bandpass', q: 1.3, attack: 0.05 });
        note(0.05, 260, 235, 0.35, 0.12, 0, 'triangle');
        splash(0.4);
    }

    // Playing the fish: the crank's angle (degrees), is it running, is W
    // held, how hard it pulls (0..1) and how much line is still out (m)
    fight(dt: number, crank: number, running: boolean, reeling: boolean, tension: number, line: number) {
        // the reel's ratchet, as far as the crank has turned
        if (reeling && !running) {
            this.clicks += (((crank - this.lastCrank) % 360 + 360) % 360) / 360 * CLICKS_A_TURN;
            for (; this.clicks >= 1; this.clicks--) click(0.4);
        }
        this.lastCrank = crank;
        // the drag, giving line
        if (running) {
            this.dragClock -= dt;
            const gap = reeling ? 0.045 : 0.024;
            for (; this.dragClock < 0; this.dragClock += gap) click(0.42, 0.03 + this.dragClock, reeling ? 3000 : 4600);
        } else this.dragClock = 0;
        // (it breaks the surface as it comes near)
        this.sloshAt -= dt;
        if (this.sloshAt < 0 && line < 3) {
            this.sloshAt = random(0.5, 1.1);
            splash(random(0.2, 0.42));
        }
        this.sing(tension);
    }

    // The line singing, higher and louder the nearer it is to snapping
    private sing(tension: number) {
        const ctx = soundSystem();
        if (!ctx) return;
        const loud = Math.max(0, (tension - 0.6) / 0.4) ** 1.5 * 0.05;
        if (!this.strain) {
            if (!loud) return;
            const tone = ctx.createOscillator(), gain = ctx.createGain();
            tone.type = 'triangle';
            gain.gain.value = 0;
            tone.connect(gain).connect(soundOutput());
            tone.start();
            this.strain = { tone, gain };
        }
        this.strain.gain.gain.setTargetAtTime(loud, ctx.currentTime, 0.05);
        this.strain.tone.frequency.setTargetAtTime(420 + 640 * tension, ctx.currentTime, 0.05);
    }

    // The line gone slack, or no line at all: no more singing
    quiet() {
        const ctx = soundSystem();
        if (!this.strain || !ctx) return;
        this.strain.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
        this.strain.tone.stop(ctx.currentTime + 0.2);
        this.strain = null;
    }

    snap() {
        this.quiet();
        burst({ volume: 0.4, seconds: 0.05, frequency: 3600, type: 'bandpass', q: 0.8, attack: 0.001 });
        note(0.1, 1150, 240, 0.25, 0.01, 0.1, 'triangle');
        burst({ volume: 0.1, seconds: 0.25, frequency: 2600, sweepTo: 700, type: 'bandpass', q: 1.2, delay: 0.03, attack: 0.03 });
        bubbles(3, 0.05, 0.5);
    }

    // Out of the hole and onto the ice (`grams`: how big)
    landed(grams: number) {
        this.quiet();
        splash(Math.min(1.4, 0.6 + Math.cbrt(grams) / 13));
        this.lastSwing = 1;
        bubbles(3, 0.03, 1.4, -0.1, 700, 1500);        // the drips
    }

    // Flapping on the ice: a slap at the end of each swing of its tail
    // (`swing` -1..1, `strength` 1..0 as it tires)
    flap(swing: number, strength: number, grams: number) {
        const side = Math.sign(swing);
        if (Math.abs(swing) < 0.9 || side === this.lastSwing || strength < 0.08) return;
        this.lastSwing = side;
        const heavy = Math.min(1, 0.25 + Math.cbrt(grams) / 14);
        burst({ volume: 0.3 * strength * heavy, seconds: 0.05, frequency: 2100 - 900 * heavy, attack: 0.002, pan: -0.3 });
        thump(0.2 * strength * heavy, 260 - 120 * heavy, 0.07, 0, -0.3);
    }

    // Back in the hole it goes
    backIn(grams: number) {
        splash(Math.min(0.7, 0.35 + Math.cbrt(grams) / 22), -0.05);
        bubbles(4, 0.05, 0.7);
    }
}
