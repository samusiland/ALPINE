import { player, onRestartRun } from './player';
import { career, earn, saveCareer } from './career';
import { findTreeCollision, type TreeTrunk } from './world/obstacles';
import { trainFromSkill } from './skierRating';
import { BIG_CHAIN, earnSpin } from './rewardSpins';
import { dailyChainBanked, dailySkill } from './dailyChallenges';

// --------------------------------------------------
// SKILL CHAINS
// As in an open-world racing game: everything stylish you do while
// skiing is a SKILL, and skills done one after another make a CHAIN.
// Each skill adds its points and raises the chain's multiplier (x1, then
// +0.25 a skill, up to x5). Keep going: if nothing new comes for a few
// seconds the chain is BANKED (points x multiplier, paid in CHF and
// REP); crash and the whole chain is LOST.
// Skills: tricks, rails and boxes, knocking someone over (tricks.ts),
// speed traps and jump zones (resort/challenges.ts), and from how you
// ski (here): SPEED (holding 70 km/h and more), CARVE (linked carved
// turns), AIR (time in the air), NEAR MISS (brushing past a tree or a
// post at speed) and POWDER (fast through deep snow off the piste).
// --------------------------------------------------

const WINDOW = 4;               // seconds for the next skill before the chain is banked
const STEP = 0.25;              // multiplier gained per skill
const MAX_MULTIPLIER = 5;
const BANK_MIN = 300;           // banked points below this pay nothing
const SPEED_KMH = 70;           // SPEED from here
const SPEED_EVERY = 1.5;        // seconds of speed per SPEED skill
const POWDER_EVERY = 2;         // seconds of fast powder per POWDER skill
const NEAR = 1.6;               // metres between you and a trunk for a NEAR MISS
const SHOWN_LINES = 4;

interface Line { name: string; points: number }

let points = 0;
let multiplier = 1;
let left = 0;                   // seconds before the chain is banked
let lines: Line[] = [];
let speedTime = 0;
let powderTime = 0;
let airTime = 0;
let wasAir = false;
let lastCarve = 0;
let carveHeld = 0;
let lastNear: TreeTrunk | null = null;
let nearCooldown = 0;
let endShownFor = 0;

let panel: HTMLDivElement | null = null;
function ensurePanel(): HTMLDivElement {
    if (!panel) {
        panel = document.createElement('div');
        panel.className = 'skill-chain';
        // (first in the HUD: the piste map, added later, covers it)
        const hud = document.querySelector('#hud') ?? document.body;
        hud.insertBefore(panel, hud.firstChild);
    }
    return panel;
}

// A skill done: its name and points (called from all over the game)
export function chainSkill(name: string, value: number) {
    if (value <= 0) return;
    if (!lines.length) { points = 0; multiplier = 1; }
    else multiplier = Math.min(MAX_MULTIPLIER, multiplier + STEP);
    points += Math.round(value);
    // (the same skill again straight after: one line, counted up)
    const last = lines[lines.length - 1];
    const base = name.replace(/ x\d+$/, '');
    if (last && last.name.replace(/ x\d+$/, '') === base) {
        const count = (Number(/ x(\d+)$/.exec(last.name)?.[1]) || 1) + 1;
        last.name = `${base} x${count}`;
        last.points += Math.round(value);
    } else {
        lines.push({ name, points: Math.round(value) });
    }
    left = WINDOW;
    endShownFor = 0;
    draw();
    trainFromSkill(name, value);
    dailySkill(name);
}

// Every frame
export function updateSkillChain(dt: number, state: { skiing: boolean; onPiste: boolean; offPiste: number }) {
    if (dt <= 0) return;
    const kmh = player.speed * 3.6;
    // lying in the snow: the chain is lost
    if (player.crashTimer > 0 && lines.length) {
        end(false);
    }
    // on a lift, in a taxi, walking: banked now
    if (!state.skiing && !player.airborne && lines.length && (player.riding || player.onFoot)) end(true);

    if (state.skiing && player.crashTimer <= 0) {
        // SPEED: holding it
        if (kmh >= SPEED_KMH && !player.airborne) {
            speedTime += dt;
            if (speedTime >= SPEED_EVERY) {
                speedTime -= SPEED_EVERY;
                chainSkill('SPEED', 30 + (kmh - SPEED_KMH) * 2);
            }
        } else speedTime = Math.max(0, speedTime - dt);
        // CARVE: a clean carved turn held, then linked into the other way
        if (player.carveDirection !== 0 && player.skid < 0.35 && kmh > 35) carveHeld += dt;
        if (player.carveDirection !== 0 && player.carveDirection !== lastCarve) {
            if (lastCarve !== 0 && carveHeld > 0.6) chainSkill('CARVE', 50 + Math.min(60, carveHeld * 25));
            carveHeld = 0;
        }
        if (player.carveDirection !== 0) lastCarve = player.carveDirection;
        // POWDER: fast through deep snow
        if (state.offPiste > 0.5 && kmh > 30 && !player.airborne) {
            powderTime += dt;
            if (powderTime >= POWDER_EVERY) {
                powderTime -= POWDER_EVERY;
                chainSkill('POWDER', 40 + kmh * 0.6);
            }
        } else powderTime = Math.max(0, powderTime - dt);
        // NEAR MISS: brushing past a trunk or a post, fast (not hitting it)
        nearCooldown -= dt;
        if (kmh > 40 && !player.airborne) {
            const close = findTreeCollision(player.x, player.z, NEAR);
            const touching = findTreeCollision(player.x, player.z, 0.5);
            if (close && !touching && close !== lastNear && close.name !== 'house' && nearCooldown <= 0) {
                lastNear = close;
                nearCooldown = 0.6;
                // (counted once you're past it without crashing: here, a
                // crash ends the chain on the same frame anyway)
                chainSkill('NEAR MISS', 100 + (kmh - 40) * 2);
            }
        }
    }
    // AIR: time off the ground, counted on landing
    if (player.airborne && !player.gliding && !player.wingsuit && !player.riding) airTime += dt;
    if (!player.airborne && wasAir) {
        if (airTime >= 0.7 && player.crashTimer <= 0) chainSkill('AIR', Math.round(airTime * 80));
        airTime = 0;
    }
    if (player.gliding || player.wingsuit) airTime = 0;
    wasAir = player.airborne;

    // the clock runs down (not while you're in the air: a jump keeps it)
    if (lines.length && !player.airborne) {
        left -= dt;
        if (left <= 0) end(true);
        else drawBar();
    }
    if (endShownFor > 0) {
        endShownFor -= dt;
        if (endShownFor <= 0) ensurePanel().classList.remove('shown', 'banked', 'lost');
    }
}

// The chain ends: banked (paid) or lost (crashed)
function end(banked: boolean) {
    const total = Math.round(points * multiplier);
    const el = ensurePanel();
    if (banked) {
        el.innerHTML = `<div class="chain-end">SKILL CHAIN BANKED</div><div class="chain-total">+${total.toLocaleString('en-GB')}</div>`;
        el.className = 'skill-chain shown banked';
        if (total >= BANK_MIN) {
            if (total > (career.stats.bestChain ?? 0)) { career.stats.bestChain = total; saveCareer(); }
            earn(Math.floor(total / 200), Math.floor(total / 100), `SKILL CHAIN ${total.toLocaleString('en-GB')}`);
            if (total >= BIG_CHAIN) earnSpin('HUGE SKILL CHAIN');
            dailyChainBanked(total);
        }
    } else {
        el.innerHTML = `<div class="chain-end">CHAIN LOST</div><div class="chain-total">${total.toLocaleString('en-GB')}</div>`;
        el.className = 'skill-chain shown lost';
    }
    endShownFor = 2.2;
    lines = [];
    points = 0;
    multiplier = 1;
    left = 0;
    speedTime = powderTime = 0;
    carveHeld = 0;
}

// Starting the run again (R or RESTART RUN) drops the chain: nothing
// paid, and a jump you were in the middle of doesn't count as landed
// (or R just before a crash would save the chain)
onRestartRun(() => {
    if (lines.length) end(false);
    airTime = 0;
    wasAir = false;
});

function draw() {
    const el = ensurePanel();
    const shown = lines.slice(-SHOWN_LINES).reverse();
    el.className = 'skill-chain shown';
    el.innerHTML = `
        <div class="chain-head"><span class="chain-mult">x${multiplier.toFixed(2).replace(/0$/, '').replace(/\.0$/, '')}</span>
        <span class="chain-points">${Math.round(points * multiplier).toLocaleString('en-GB')}</span></div>
        <div class="chain-bar"><span></span></div>
        ${shown.map((l, i) => `<div class="chain-line${i === 0 ? ' new' : ''}"><span>${l.name}</span><span>+${l.points}</span></div>`).join('')}`;
    drawBar();
}

function drawBar() {
    const bar = panel?.querySelector<HTMLSpanElement>('.chain-bar span');
    if (bar) bar.style.width = `${Math.max(0, Math.min(1, left / WINDOW)) * 100}%`;
}

// (for tests)
export function chainState() {
    return { points, multiplier, left, lines: lines.map(l => `${l.name} +${l.points}`) };
}
