import * as pc from 'playcanvas';
import { cameraEntity } from './engine';
import { surfaceHeight } from './world/ground';
import { player } from './player';
import { skier } from './skier';
import { isMenuOpen } from './menu';
import { snapCamera } from './camera';
import { setLens } from './postEffects';
import { clipsSupported, filmClip, type Clip } from './clip';
import { watchTricks } from './tricks';

// --------------------------------------------------
// REPLAY (L)
// The last 40 seconds of skiing, watched again like on TV. While you ski
// the whole skier (every joint of the body, the skis, the poles) is
// written down 30 times a second; L stops the game and plays it back,
// smoothly in between, from one of three cameras:
//   TV       cameras by the side of the piste, zoomed in on you, cutting
//            from one to the next as you go by
//   CHASE    just behind you
//   DRONE    high to one side, following
//   C   camera      SPACE   pause        S   slow motion
//   ← →  back / forward (hold)            H   hide the panel
//   L   back to the game                  V   save a clip (clip.ts)
// After a race (resort/resortRaces.ts) a short one plays by itself, as
// on television (startRaceReplay): your fastest stretch, then the finish
// with its last moment in slow motion, the split times coming up as you
// pass them (markReplay). ENTER skips it.
// A lift, a taxi, the map's teleport or the wing starts a new recording:
// the replay is always of one stretch of skiing.
// --------------------------------------------------

const RATE = 30;                    // samples a second
const KEEP = 40;                    // seconds kept
const LEAST = 3;                    // seconds needed for a replay
const JUMP = 40;                    // metres between two samples: teleported
const SCRUB = 4;                    // times as fast holding ← →
const SLOW = 0.25;

type CameraMode = 'TV' | 'CHASE' | 'DRONE';
const MODES: CameraMode[] = ['TV', 'CHASE', 'DRONE'];

interface Sample {
    x: number; y: number; z: number;
    heading: number;
    speed: number;
    pose: Float32Array;             // every node: position (3) and rotation (4)
}

let nodes: pc.GraphNode[] = [];
const samples: Sample[] = [];
let recorded = 0;                   // samples ever written (the first kept is recorded - samples.length)
let sinceSample = 0;
let gap = 0;

let active = false;
let time = 0;                       // seconds into the replay
let paused = false;
let slow = false;
let mode: CameraMode = 'TV';
let hidden = false;
let live: Float32Array | null = null;   // the skier as it was, put back after
const held = new Set<string>();

// the TV camera standing beside the piste
const tv = new pc.Vec3();
let tvSet = false;
let tvSide = 1;
let tvAge = 0;                      // seconds on this camera
const smooth = new pc.Vec3();
let smoothSet = false;

const panel = document.createElement('div');
panel.className = 'replay-panel';
panel.innerHTML = `
    <div class="replay-top"><span class="replay-dot"></span>REPLAY<span class="replay-mode"></span><span class="replay-speed"></span></div>
    <div class="replay-bar"><span></span></div>
    <div class="replay-keys">C CAMERA · SPACE PAUSE · S SLOW MOTION · ← → BACK / FORWARD · H HIDE · L BACK TO THE GAME</div>
    <button class="replay-clip">V  SAVE A CLIP</button>`;
document.body.appendChild(panel);
const modeLabel = panel.querySelector<HTMLElement>('.replay-mode')!;
const speedLabel = panel.querySelector<HTMLElement>('.replay-speed')!;
const bar = panel.querySelector<HTMLElement>('.replay-bar span')!;

// ---------- A CLIP OF IT ----------
// 12 seconds of the replay as a video: round the trick, crash or finish
// nearest to where you are in it, or from here on

interface Moment { at: number; text: string }       // (at: the sample, counted from the first ever)
const moments: Moment[] = [];
const CLIP_BEFORE = 7.5, CLIP_AFTER = 4.5;          // seconds round the moment
const LABEL_SHOWN = 3;
let clip: { film: Clip; to: number } | null = null;

function addMoment(text: string) {
    const first = recorded - samples.length;
    while (moments.length && moments[0].at < first) moments.shift();
    moments.push({ at: recorded - 1, text });
}
watchTricks(e => {
    if (e.quality === 'crash') return;              // (every crash is noticed in recordReplay)
    if (e.kind === 'slide' || e.halfTurns || e.flipTurns || e.grab || e.airTime > 1.2) addMoment(e.name || 'BIG AIR');
});

const clipButton = panel.querySelector<HTMLButtonElement>('.replay-clip')!;
if (!clipsSupported()) clipButton.style.display = 'none';
clipButton.addEventListener('mousedown', event => event.preventDefault());       // (no focus: SPACE is the replay's)
clipButton.addEventListener('click', () => startClip());

function startClip() {
    if (!active || race || clip || !clipsSupported()) return;
    const first = recorded - samples.length;
    const near = moments.map(m => ({ t: (m.at - first) / RATE, m })).filter(o => o.t >= 0 && o.t <= length())
        .sort((a, b) => Math.abs(a.t - time) - Math.abs(b.t - time))[0];
    let from = near ? near.t - CLIP_BEFORE : time, to = near ? near.t + CLIP_AFTER : time + CLIP_BEFORE + CLIP_AFTER;
    // (as long as it can be, inside what was recorded)
    if (to > length()) { from -= to - length(); to = length(); }
    if (from < 0) { to = Math.min(length(), to - from); from = 0; }
    const film = filmClip(() => {
        const { a, b, f } = at(time);
        const now = moments.find(m => { const t = (m.at - first) / RATE; return time >= t && time < t + LABEL_SHOWN; });
        return { speed: (a.speed + (b.speed - a.speed) * f) * 3.6, label: now?.text ?? '' };
    }, name => {
        clipButton.textContent = name ? `SAVED TO YOUR DOWNLOADS: ${name}` : 'COULD NOT SAVE A CLIP HERE';
        window.setTimeout(() => { clipButton.textContent = 'V  SAVE A CLIP'; }, 5000);
    });
    if (!film) return;
    clip = { film, to };
    clipButton.textContent = 'FILMING...';
    time = from;
    paused = false;
    slow = false;
    tvSet = false;
    smoothSet = false;
}

function endClip(keep: boolean) {
    if (!clip) return;
    if (keep) clip.film.stop(); else { clip.film.cancel(); clipButton.textContent = 'V  SAVE A CLIP'; }
    clip = null;
}

// (another tab: the game stops drawing, so there'd be nothing to film)
document.addEventListener('visibilitychange', () => { if (document.hidden) endClip(false); });

export function isReplay(): boolean {
    return active;
}

function collect(): pc.GraphNode[] {
    const list: pc.GraphNode[] = [];
    const walk = (n: pc.GraphNode) => { list.push(n); for (const c of n.children) walk(c); };
    walk(skier);
    return list;
}

function pose(): Float32Array {
    const out = new Float32Array(nodes.length * 7);
    for (let i = 0; i < nodes.length; i++) {
        const p = nodes[i].getLocalPosition(), r = nodes[i].getLocalRotation();
        out.set([p.x, p.y, p.z, r.x, r.y, r.z, r.w], i * 7);
    }
    return out;
}

const qa = new pc.Quat(), qb = new pc.Quat();
function apply(a: Float32Array, b: Float32Array, t: number) {
    for (let i = 0; i < nodes.length; i++) {
        const o = i * 7;
        nodes[i].setLocalPosition(a[o] + (b[o] - a[o]) * t, a[o + 1] + (b[o + 1] - a[o + 1]) * t, a[o + 2] + (b[o + 2] - a[o + 2]) * t);
        qa.set(a[o + 3], a[o + 4], a[o + 5], a[o + 6]);
        qb.set(b[o + 3], b[o + 4], b[o + 5], b[o + 6]);
        nodes[i].setLocalRotation(qa.slerp(qa, qb, t));
    }
}

function skiing(): boolean {
    return skier.enabled && !player.riding && !player.onCarpet && player.towed < 0 && !player.inTaxi && !player.inHeli
        && !player.indoors && !player.gliding && !player.wingsuit && !player.climbing;
}

// Every frame of the game (after the skier is drawn): written down
export function recordReplay(dt: number) {
    if (!skiing()) {
        gap += dt;
        if (gap > 1) samples.length = 0;
        return;
    }
    gap = 0;
    sinceSample += dt;
    if (sinceSample < 1 / RATE && samples.length) return;
    sinceSample = 0;
    // (the skier rebuilt, e.g. a new outfit: start again)
    if (!nodes.length || nodes[0] !== skier || countNodes() !== nodes.length) {
        nodes = collect();
        samples.length = 0;
    }
    // (where the skier is drawn: raised onto the drawn snow, see
    // updateSkierPosition, or the skis disappear into it in the replay)
    const at = skier.getPosition();
    const last = samples[samples.length - 1];
    if (last && Math.hypot(at.x - last.x, at.z - last.z, at.y - last.y) > JUMP) samples.length = 0;
    samples.push({ x: at.x, y: at.y, z: at.z, heading: player.heading, speed: player.speed, pose: pose() });
    recorded++;
    if (samples.length > KEEP * RATE) samples.shift();
    if (player.crashTimer > 0 && !wasCrashed) addMoment('CRASH!');
    wasCrashed = player.crashTimer > 0;
}
let wasCrashed = false;

function countNodes(): number {
    let n = 0;
    const walk = (g: pc.GraphNode) => { n++; for (const c of g.children) walk(c); };
    walk(skier);
    return n;
}

function length(): number {
    return (samples.length - 1) / RATE;
}

function start(): boolean {
    if (length() < LEAST) return false;
    active = true;
    live = pose();
    time = 0;
    paused = false;
    slow = false;
    tvSet = false;
    smoothSet = false;
    held.clear();
    setHidden(false);
    return true;
}

function stop() {
    endClip(false);
    active = false;
    held.clear();
    setLens(null);
    if (live) {
        // (the live skier back where it was)
        apply(live, live, 0);
        live = null;
    }
    panel.style.display = 'none';
    const hud = document.querySelector<HTMLElement>('#hud');
    if (hud) hud.style.opacity = '';
    snapCamera();
}

function setHidden(hide: boolean) {
    hidden = hide;
    panel.style.display = active && !hide ? 'block' : 'none';
    const hud = document.querySelector<HTMLElement>('#hud');
    if (hud) hud.style.opacity = active ? '0' : '';
}

// (when L can't start one: why)
let refuse: (text: string) => void = () => {};
export function onReplayRefused(show: (text: string) => void) {
    refuse = show;
}

// (caught before the game's own keys while it's on)
window.addEventListener('keydown', event => {
    const k = event.key.toLowerCase();
    // (R: no replay, straight into the race again; the race hears it too)
    if (active && race && !event.repeat && k === 'r') { endRace(); return; }
    if (active && race && !event.repeat && (k === 'enter' || k === 'x' || k === 'l')) {
        endRace();
        event.stopImmediatePropagation();
        return;
    }
    if (k === 'l' && !event.repeat && !isMenuOpen()) {
        if (active) { stop(); event.stopImmediatePropagation(); return; }
        if (!skiing()) return;
        if (!start()) refuse('NOTHING TO REPLAY YET: SKI A LITTLE FIRST');
        event.stopImmediatePropagation();
        return;
    }
    // (P: photo mode works in a replay too)
    // (the menu or photo mode in the middle of filming: no clip)
    if (k === 'escape' || k === 'p') endClip(false);
    if (!active || k === 'escape' || k === 'p') return;
    event.stopImmediatePropagation();
    if (k.startsWith('arrow') || k === ' ') event.preventDefault();
    if (clip) return;                   // (filming: the other keys wait)
    held.add(k);
    if (event.repeat) return;
    if (k === 'v') { startClip(); return; }
    if (k === ' ') paused = !paused;
    else if (k === 's') slow = !slow;
    else if (k === 'c') { mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length]; tvSet = false; smoothSet = false; }
    else if (k === 'h') setHidden(!hidden);
}, true);
window.addEventListener('keyup', event => held.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => held.clear());

// Where the recording is at time t (between two samples)
function at(t: number): { a: Sample; b: Sample; f: number } {
    const s = Math.max(0, Math.min(samples.length - 1.0001, t * RATE));
    const i = Math.floor(s);
    return { a: samples[i], b: samples[i + 1], f: s - i };
}

function placeAt(t: number): pc.Vec3 {
    const { a, b, f } = at(t);
    return new pc.Vec3(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
}

// A TV camera a little way down the piste, to the side of where you'll go
function placeTv(now: pc.Vec3) {
    const ahead = Math.min(length(), time + 2.5);
    const p = placeAt(ahead), q = placeAt(Math.min(length(), ahead + 0.3));
    let dx = q.x - p.x, dz = q.z - p.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.01) { dx = p.x - now.x; dz = p.z - now.z; }
    const n = Math.hypot(dx, dz) || 1;
    tvSide = -tvSide;
    // (a spot that sees you now and as you go by: the other side, further
    // off or higher up if a rise in the snow is in the way)
    const seen = (c: pc.Vec3) => visible(c, now) && visible(c, p);
    const c = new pc.Vec3();
    for (const lift of [2, 5, 9, 15]) {
        for (const side of [tvSide, -tvSide]) {
            for (const off of [16, 24, 10]) {
                const x = p.x + (-dz / n) * off * side, z = p.z + (dx / n) * off * side;
                c.set(x, surfaceHeight(x, z) + lift + Math.random(), z);
                if (seen(c)) { tv.copy(c); tvSet = true; return; }
            }
        }
    }
    tv.copy(c);
    tvSet = true;
}

// Nothing (the snow) between the camera and the skier
function visible(from: pc.Vec3, to: pc.Vec3): boolean {
    for (let i = 1; i < 12; i++) {
        const t = i / 12;
        const x = from.x + (to.x - from.x) * t, z = from.z + (to.z - from.z) * t;
        if (surfaceHeight(x, z) > from.y + (to.y + 0.6 - from.y) * t) return false;
    }
    return true;
}

const target = new pc.Vec3();
const want = new pc.Vec3();
function updateCamera(dt: number) {
    const { a, b, f } = at(time);
    const heading = (a.heading + ((((b.heading - a.heading) % 360) + 540) % 360 - 180) * f) * Math.PI / 180;
    target.set(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f + 1, a.z + (b.z - a.z) * f);
    let fov = 60;
    if (mode === 'TV') {
        const d = tvSet ? Math.hypot(tv.x - target.x, tv.z - target.z) : Infinity;
        // (cut to the next camera once you're past this one)
        const along = tvSet ? (target.x - tv.x) * Math.sin(heading) + (target.z - tv.z) * Math.cos(heading) : 0;
        tvAge += dt;
        // (hidden for a moment is fine: not cutting every frame)
        if (!tvSet || d > 140 || along > 25 || (tvAge > 1 && !visible(tv, target))) { placeTv(target); tvAge = 0; }
        const dist = Math.hypot(tv.x - target.x, tv.y - target.y, tv.z - target.z);
        // (zoomed so you stay about the same size)
        fov = Math.max(8, Math.min(55, 2 * Math.atan(4.5 / dist) * 180 / Math.PI));
        cameraEntity.setPosition(tv);
        // (a long TV lens: you sharp, the slope behind softly blurred)
        setLens({ still: false, focus: dist, depth: Math.max(1.5, dist * 0.12), blur: 3 });
    } else {
        const back = mode === 'CHASE' ? 6 : 18, up = mode === 'CHASE' ? 2.2 : 14, side = mode === 'CHASE' ? 0 : 16;
        want.set(
            target.x - Math.sin(heading) * back + Math.cos(heading) * side,
            target.y + up,
            target.z - Math.cos(heading) * back - Math.sin(heading) * side);
        if (!smoothSet) { smooth.copy(want); smoothSet = true; }
        const k = 1 - Math.exp(-dt * (mode === 'CHASE' ? 6 : 2.5));
        smooth.lerp(smooth, want, k);
        smooth.y = Math.max(smooth.y, surfaceHeight(smooth.x, smooth.z) + 1);
        fov = mode === 'CHASE' ? 62 : 50;
        cameraEntity.setPosition(smooth);
        setLens(null);
    }
    cameraEntity.lookAt(target);
    cameraEntity.camera!.fov = fov;
}

// Every frame while it's on (the game itself is stopped)
export function updateReplay(dt: number) {
    if (race) return updateRace(dt);
    const scrub = (held.has('arrowright') ? 1 : 0) - (held.has('arrowleft') ? 1 : 0);
    if (scrub) time += scrub * SCRUB * dt;
    else if (!paused) time += dt * (slow ? SLOW : 1);
    if (clip && time >= clip.to - 0.05) { time = Math.min(time, length() - 0.001); endClip(true); paused = true; }
    // (round again from the start)
    if (time > length()) { time = 0; tvSet = false; smoothSet = false; }
    if (time < 0) time = 0;
    const { a, b, f } = at(time);
    skier.setPosition(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
    apply(a.pose, b.pose, f);
    updateCamera(dt);
    modeLabel.textContent = ` · ${mode}`;
    speedLabel.textContent = `${Math.round((a.speed + (b.speed - a.speed) * f) * 3.6)} KM/H${paused ? ' · PAUSED' : slow ? ' · SLOW MOTION' : ''}`;
    bar.style.width = `${(time / length()) * 100}%`;
}

// ---------- THE RACE REPLAY ----------

interface Mark { at: number; text: string; good: boolean; finish: boolean }     // (at: the sample, counted from the first ever)
const marks: Mark[] = [];
interface Cut { from: number; to: number; slowFrom: number; slowTo: number }    // seconds into the recording
let race: { cuts: Cut[]; k: number; done: () => void; markTimer: number; modeBefore: CameraMode } | null = null;
const RACE_SLOW = 0.35;             // the finish in slow motion: this fast
const MARK_SHOWN = 2.6;             // seconds a split time stays up

const bug = document.createElement('div');
bug.className = 'tv-replay';
bug.innerHTML = `
    <div class="tv-bug"><span class="tv-dot"></span>REPLAY<span class="tv-title"></span><span class="tv-speed"></span></div>
    <div class="tv-slow">SLOW MOTION</div>
    <div class="tv-mark"></div>
    <div class="tv-wipe"></div>
    <div class="tv-keys">ENTER SKIP</div>`;
document.body.appendChild(bug);
const bugTitle = bug.querySelector<HTMLElement>('.tv-title')!;
const bugSpeed = bug.querySelector<HTMLElement>('.tv-speed')!;
const bugSlow = bug.querySelector<HTMLElement>('.tv-slow')!;
const bugMark = bug.querySelector<HTMLElement>('.tv-mark')!;
const bugWipe = bug.querySelector<HTMLElement>('.tv-wipe')!;

// Something to show when the replay gets here (a split time, the finish)
export function markReplay(text: string, good: boolean, finish = false) {
    const first = recorded - samples.length;
    while (marks.length && marks[0].at < first) marks.shift();
    marks.push({ at: Math.max(first, recorded - 1), text, good, finish });
    if (finish) addMoment(text);
}

// The race is over: play it back like television, then `done`. False
// (and nothing happens) if there isn't enough of it recorded.
export function startRaceReplay(title: string, done: () => void): boolean {
    if (active) return false;
    const first = recorded - samples.length;
    const finish = [...marks].reverse().find(m => m.finish && m.at >= first);
    if (!finish) return false;
    const fi = (finish.at - first) / RATE;
    if (fi < 4) return false;
    const cuts: Cut[] = [];
    // your fastest moment before the run-in to the finish
    let best = -1;
    for (let i = 0; i < Math.floor((fi - 9) * RATE); i++) if (best < 0 || samples[i].speed > samples[best].speed) best = i;
    if (best >= 0) {
        const from = Math.max(0, best / RATE - 3), to = Math.min(fi - 7, best / RATE + 2.5);
        if (to - from >= 3) cuts.push({ from, to, slowFrom: -1, slowTo: -1 });
    }
    // the finish: the last few seconds, slowing right down as you cross
    cuts.push({ from: Math.max(0, fi - 6), to: Math.min(length(), fi + 1.3), slowFrom: fi - 1.0, slowTo: fi + 0.5 });
    const modeBefore = mode;
    mode = 'TV';
    if (!start()) { mode = modeBefore; return false; }
    race = { cuts, k: 0, done, markTimer: 0, modeBefore };
    time = cuts[0].from;
    panel.style.display = 'none';
    bugTitle.textContent = ` · ${title}`;
    bug.classList.add('open');
    bugMark.classList.remove('open');
    wipe();
    return true;
}

function wipe() {
    bugWipe.classList.remove('go');
    void bugWipe.offsetWidth;
    bugWipe.classList.add('go');
}

function endRace() {
    if (!race) return;
    const { done, modeBefore } = race;
    race = null;
    mode = modeBefore;
    bug.classList.remove('open');
    stop();
    done();
}

function updateRace(dt: number) {
    const r = race!;
    const cut = r.cuts[r.k];
    const slowNow = time >= cut.slowFrom && time <= cut.slowTo;
    const before = time;
    time += dt * (slowNow ? RACE_SLOW : 1);
    if (time >= cut.to) {
        r.k++;
        if (r.k >= r.cuts.length) return endRace();
        time = r.cuts[r.k].from;
        tvSet = false;
        wipe();
    }
    // the split times as you pass them
    const first = recorded - samples.length;
    for (const m of marks) {
        const t = (m.at - first) / RATE;
        if (t > before && t <= time) {
            bugMark.textContent = m.text;
            bugMark.className = `tv-mark open ${m.good ? 'good' : 'bad'}`;
            r.markTimer = MARK_SHOWN;
        }
    }
    r.markTimer -= dt;
    if (r.markTimer <= 0) bugMark.classList.remove('open');
    const { a, b, f } = at(time);
    skier.setPosition(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
    apply(a.pose, b.pose, f);
    updateCamera(dt);
    bugSlow.classList.toggle('open', slowNow);
    bugSpeed.textContent = ` · ${Math.round((a.speed + (b.speed - a.speed) * f) * 3.6)} KM/H`;
}
