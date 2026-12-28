import { career, formatChf, levelOf, TOP_RACE_LEVEL, placeName, profile, raceName, registerHub } from '../career';
import { settings } from '../settings';
import { flag } from '../nations';
import { seasonSummary, disciplineName } from './season.ts';
import { rivalSummary } from './rivalStory.ts';
import { sponsorSummary } from './sponsors.ts';
import { DIFFICULTY, ELITE_PACE } from './resortRaces.ts';
import * as pc from 'playcanvas';
import { setMenuScenery } from '../camera';
import { currentMenuPage } from '../menu';
import { surfaceHeight } from '../world/ground';
import { dayCardHtml, todaysResult } from '../runOfTheDay';
import { weeklyGoal } from '../dailyChallenges';

// --------------------------------------------------
// THE CAREER HUB
// The first thing you see when the game starts (and from the pause menu):
// who you are, your season's next race (GO takes you there), the
// standings, the rival in your way, your sponsors, and how hard the
// racing is. SKI closes it and you're on the mountain.
// --------------------------------------------------

const escape = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

registerHub(() => {
    const level = levelOf(career.reputation);
    const me = profile();
    const season = seasonSummary();
    const rival = rivalSummary();
    const sponsors = sponsorSummary();

    // you
    const who = `
        <div class="hub-card hub-you">
            <div class="hub-name">${escape(me.name ? me.name.toUpperCase() : raceName())} <span>${flag(me.nation)} ${me.nation}${me.club ? ` · ${escape(me.club.toUpperCase())}` : ''}</span></div>
            <div class="hub-level">LEVEL ${level.level} · ${level.title.toUpperCase()}</div>
            <div class="career-bar large"><span style="width:${Math.round(level.progress * 100)}%"></span></div>
            <div class="hub-money">${formatChf(career.chf)}</div>
        </div>`;

    // the season: next event and the standings
    let next = '';
    if (season) {
        const n = season.next;
        const event = n ? `
            <div class="hub-event">
                <div class="hub-small">NEXT · EVENT ${season.done + 1} OF ${season.count}</div>
                <div class="hub-big">${n.slot.title} · ${disciplineName(n.slot.discipline).toUpperCase()}</div>
                <div class="hub-small">${escape(n.name)}</div>
            </div>
            <button class="hub-go" data-action="race-go" data-race="${n.id}">GO TO THE START</button>` : '';
        const table = season.top.map(r => `<div class="hub-row${r.you ? ' you' : ''}"><span>${escape(r.name.toUpperCase())}</span><span>${flag(r.nation)} ${r.nation}</span><span>${r.points} PTS</span></div>`).join('');
        next = `
            <div class="hub-card">
                <div class="hub-heading">SEASON ${season.number} · ${season.circuit.toUpperCase()}</div>
                ${event}
                <div class="hub-small hub-standing">${season.done === 0 ? 'STANDINGS · NO RACES YET' : `YOU ARE ${placeName(season.rank).toUpperCase()} WITH ${season.points} POINTS`}</div>
                ${table}
            </div>`;
    }

    // the rival
    let rivalCard = '';
    if (rival) {
        const r = rival.rival;
        const status = rival.settled ? 'RIVALRY SETTLED ✓' : `GRUDGE MATCH: ${r.grudge.title} ${disciplineName(r.grudge.discipline).toUpperCase()} (3 AT ITS START)`;
        rivalCard = `
            <div class="hub-card">
                <div class="hub-heading">YOUR RIVAL</div>
                <div class="hub-big">${r.name.toUpperCase()} <span class="hub-small">${flag(r.nation)} ${r.nation}</span></div>
                <div class="hub-small">${r.style}</div>
                <div class="hub-small hub-gold">HEAD TO HEAD ${rival.won}–${rival.lost} · ${status}</div>
            </div>`;
    }

    // sponsors
    const deals = sponsors.active.map(a => `
        <div class="hub-deal"><div class="hub-big">${a.sponsor.toUpperCase()}</div>${a.goals.map(g => `<div class="hub-small">${g}</div>`).join('')}</div>`).join('');
    const sponsorCard = `
        <div class="hub-card">
            <div class="hub-heading">SPONSORS</div>
            ${deals || '<div class="hub-small">No contracts yet.</div>'}
            ${sponsors.free > 0 && sponsors.offers ? `<div class="hub-small hub-gold">${sponsors.offers} OFFER${sponsors.offers > 1 ? 'S' : ''} WAITING ON THE CAREER PAGE</div>` : ''}
        </div>`;

    // how hard
    const buttons = (Object.keys(DIFFICULTY) as (keyof typeof DIFFICULTY)[]).map(k =>
        `<button data-option="${k}" class="${settings.raceDifficulty === k ? 'selected' : ''}">${DIFFICULTY[k].label.toUpperCase()}</button>`).join('');
    const d = DIFFICULTY[settings.raceDifficulty] ?? DIFFICULTY.normal;
    const difficulty = `
        <div class="hub-card">
            <div class="hub-heading">RACE DIFFICULTY</div>
            <div class="segmented hub-difficulty" data-choice="raceDifficulty">${buttons}</div>
            ${level.level > TOP_RACE_LEVEL ? `<div class="hub-small hub-gold">ELITE LEVEL ${level.level}: THE WORLD CUP FIELD IS ${(ELITE_PACE * (level.level - TOP_RACE_LEVEL) * 100).toFixed(1)}% FASTER AGAINST YOU</div>` : ''}
            <div class="hub-small">The other racers ${d.time === 1 ? 'at their usual pace' : `${Math.round(Math.abs(1 - d.time) * 100)}% ${d.time < 1 ? 'faster' : 'slower'}`} · prizes ×${d.pay}</div>
        </div>`;

    // one thing to do next (the first of these that fits)
    const week = weeklyGoal();
    const button = (action: string, text: string, extra = '') => `<button class="hub-go" data-action="${action}"${extra}>${text}</button>`;
    const raced = Object.keys(career.races).length > 0;
    const up = (career.spins ?? 0) > 0 ? { big: 'YOU HAVE A REWARD SPIN WAITING', small: 'See what you won.', go: button('spin', 'SPIN IT') }
        : !raced && season?.next ? { big: 'YOUR FIRST RACE', small: `${disciplineName(season.next.slot.discipline)} on ${escape(season.next.name)}.`, go: button('race-go', 'GO TO THE START', ` data-race="${season.next.id}"`) }
        : dayCardHtml() && !todaysResult().tries ? { big: 'TODAY\'S RUN OF THE DAY', small: 'The same course for everyone, new every day.', go: button('day-go', 'SKI IT') }
        : !week.done && week.now >= week.goal * 0.6 ? { big: `NEARLY THERE: ${week.title}`, small: `${week.now} of ${week.goal}${week.unit.toLowerCase()} so far.`, go: button('hub-ski', 'SKI') }
        : season?.next ? { big: `NEXT RACE: ${season.next.slot.title}`, small: `${disciplineName(season.next.slot.discipline)} on ${escape(season.next.name)}.`, go: button('race-go', 'GO TO THE START', ` data-race="${season.next.id}"`) }
        : { big: week.title, small: `${week.now} of ${week.goal}${week.unit.toLowerCase()} so far.`, go: button('hub-ski', 'SKI') };
    const nextUp = `<div class="hub-card hub-next"><div><div class="hub-heading">NEXT UP</div><div class="hub-big">${up.big}</div><div class="hub-small">${up.small}</div></div>${up.go}</div>`;

    return `
        <div class="hub-grid">
            ${nextUp}
            <div class="hub-column">${who}${dayCardHtml()}${next}</div>
            <div class="hub-column">${rivalCard}${sponsorCard}${difficulty}</div>
        </div>
        <div class="hub-buttons">
            <button class="hub-ski" data-action="hub-ski">SKI</button>
            <button class="menu-button" data-action="career">CAREER PAGE</button>
        </div>`;
});

// --------------------------------------------------
// BEHIND THE HUB: A SLOW TOUR OF ZERMATT
// Real places, in turn, each fading into the next:
//  - Gornergrat, the classic view across to the Matterhorn
//  - from Trockener Steg, flying in over the glacier towards the east face
//  - rising over the Schwarzsee, right under the mountain
//  - a slow circle round the Matterhorn itself
// (positions on the map: east, south, from the resort's own data)
// --------------------------------------------------

const MATTERHORN = { x: -4939, z: -1437 };
const GORNERGRAT = { x: 4830, z: -2206 };
const TROCKENER_STEG = { x: -39, z: -876 };
const SCHWARZSEE = { x: -1042, z: -3183 };

const SHOT_TIME = 14;          // seconds a view lasts
const FADE_TIME = 0.9;         // seconds to fade through black between them

type Shot = (t: number, position: pc.Vec3, target: pc.Vec3) => number;   // (t 0..1) fills them in, gives the field of view

// The summit (a little below the highest point, so it sits in the picture)
function summit(target: pc.Vec3, below = 150) {
    target.set(MATTERHORN.x, surfaceHeight(MATTERHORN.x, MATTERHORN.z) - below, MATTERHORN.z);
}
// Towards the Matterhorn from a place, and to its side
function towards(from: { x: number; z: number }) {
    const dx = MATTERHORN.x - from.x, dz = MATTERHORN.z - from.z;
    const length = Math.hypot(dx, dz);
    return { x: dx / length, z: dz / length, sideX: -dz / length, sideZ: dx / length };
}
// A point above the ground (at least `up` metres above it)
function above(position: pc.Vec3, x: number, z: number, up: number) {
    position.set(x, surfaceHeight(x, z) + up, z);
}
const ease = (t: number) => t * t * (3 - 2 * t);

const SHOTS: Shot[] = [
    // Gornergrat: out in front of the ridge, drifting sideways past the view
    (t, position, target) => {
        const d = towards(GORNERGRAT);
        const along = 380, side = -90 + 180 * t;   // (low: the ridge's snow in front)
        above(position, GORNERGRAT.x + d.x * along + d.sideX * side, GORNERGRAT.z + d.z * along + d.sideZ * side, 30);
        summit(target);
        return 34;
    },
    // Trockener Steg: flying in over the glacier, towards the east face
    (t, position, target) => {
        const d = towards(TROCKENER_STEG);
        const along = 200 + 700 * t;
        above(position, TROCKENER_STEG.x + d.x * along + d.sideX * 250, TROCKENER_STEG.z + d.z * along + d.sideZ * 250, 140);
        summit(target, 500);
        return 46;
    },
    // Schwarzsee: from behind the lake, rising up the face
    (t, position, target) => {
        const d = towards(SCHWARZSEE);
        above(position, SCHWARZSEE.x - d.x * 180, SCHWARZSEE.z - d.z * 180, 12 + 90 * ease(t));
        summit(target, 250 - 150 * t);
        return 44;
    },
    // Round the Matterhorn, from the Zermatt side
    (t, position, target) => {
        const d = towards(GORNERGRAT);
        const from = Math.atan2(-d.x, -d.z);              // the direction from the peak towards Gornergrat
        const angle = from - 0.35 + 0.5 * t;
        const radius = 4300;
        const x = MATTERHORN.x + Math.sin(angle) * radius, z = MATTERHORN.z + Math.cos(angle) * radius;
        const top = surfaceHeight(MATTERHORN.x, MATTERHORN.z);
        position.set(x, Math.max(top - 250, surfaceHeight(x, z) + 150), z);
        summit(target, 600);
        return 40;
    },
];

let tourTime = 0;
// (jump to a moment of the tour: for tests)
export function setTourTime(seconds: number) {
    tourTime = seconds;
}
let lastNow = 0;
let fade: HTMLDivElement | null = null;
const lifted = new pc.Vec3();

setMenuScenery((_dt, menuOpen, position, target) => {
    const showing = menuOpen && currentMenuPage() === 'hub';
    document.body.classList.toggle('hub-scenery', showing);
    if (!fade) {
        fade = document.createElement('div');
        fade.className = 'hub-fade';
        const menu = document.querySelector('#menu');
        if (menu) menu.parentElement!.insertBefore(fade, menu);
        else document.body.appendChild(fade);
    }
    if (!showing) {
        fade.style.opacity = '0';
        lastNow = 0;
        return null;
    }
    // (by the real clock: the tour keeps its pace whatever the frame rate)
    const now = performance.now() / 1000;
    tourTime += lastNow === 0 ? 0 : Math.min(0.25, now - lastNow);
    lastNow = now;
    const time = tourTime % (SHOT_TIME * SHOTS.length);
    const index = Math.floor(time / SHOT_TIME);
    const within = time - index * SHOT_TIME;
    const fov = SHOTS[index](within / SHOT_TIME, position, target);
    // The panel covers the left of the screen: aim a little left of the
    // mountain, so it stands in the open part on the right
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const halfWidth = Math.tan(fov * Math.PI / 360) * aspect;
    const dx = target.x - position.x, dz = target.z - position.z;
    const flat = Math.hypot(dx, dz) || 1;
    const shift = flat * 0.4 * halfWidth;                     // 40% of the way to the right edge
    // (right of the view, looking along dx,dz, is (-dz, dx) normalised... west when looking south)
    target.x += (dz / flat) * shift;
    target.z -= (dx / flat) * shift;
    // (never under the ground just in front, looking over a ridge)
    lifted.lerp(position, target, 0.02);
    const ground = surfaceHeight(lifted.x, lifted.z) + 6;
    if (position.y < ground) position.y = ground;
    // through black between the views
    const edge = Math.min(within, SHOT_TIME - within);
    fade.style.opacity = String(Math.max(0, 1 - edge / FADE_TIME));
    fade.dataset.shot = `${index} ${(within / SHOT_TIME).toFixed(2)}`;   // (for tests)
    return fov;
});
