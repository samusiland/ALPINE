import { career, formatChf, levelOf, TOP_RACE_LEVEL, placeName, profile, raceName, registerHub, registerRating } from '../career';
import { nextOpening } from '../unlocks';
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
import { daySummary } from '../runOfTheDay';
import { weeklyGoal } from '../dailyChallenges';

// --------------------------------------------------
// THE CAREER HUB
// The first thing you see when the game starts (and from the pause menu).
// Short, so it fits a small window without scrolling: who you are, a big
// SKI button (that closes it and you're on the mountain), and one line
// for each thing there is to do now, the one to do next on top. All the
// rest is on the career page: the standings, your rival and how hard the
// racing is under RACES (below), your sponsors under SPONSORS.
// --------------------------------------------------

const escape = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

registerHub(() => {
    const level = levelOf(career.reputation);
    const me = profile();
    const season = seasonSummary(), race = season?.next;
    const sponsors = sponsorSummary();
    const day = daySummary();
    const week = weeklyGoal();
    const raced = Object.keys(career.races).length > 0;

    // each thing to do: a line you click (`more`: a small button beside it)
    interface Line { what: string; big: string; small: string; action: string; extra?: string; more?: string }
    const lines: Record<'spin' | 'race' | 'day' | 'week', Line | null> = {
        spin: (career.spins ?? 0) > 0 ? { what: 'REWARD SPIN', big: 'ONE IS WAITING FOR YOU', small: 'See what you won.', action: 'spin' } : null,
        race: season && race ? {
            what: raced ? 'NEXT RACE' : 'YOUR FIRST RACE',
            big: `${race.slot.title} · ${disciplineName(race.slot.discipline).toUpperCase()}`,
            small: `${escape(race.name)} · ${season.done === 0 ? `event 1 of ${season.count}` : `you are ${placeName(season.rank)} after ${season.done} of ${season.count}`}`,
            action: 'race-go', extra: ` data-race="${race.id}"`
        } : null,
        day: day ? {
            what: 'RUN OF THE DAY', big: day.label, small: day.tries ? day.status : 'The same course for everyone, new every day.',
            action: 'day-go', more: day.done ? '<button class="hub-share" data-action="day-share">SHARE</button>' : ''
        } : null,
        week: { what: 'THIS WEEK', big: week.title, small: `${week.now} of ${week.goal}${week.unit.toLowerCase()} so far.`, action: 'hub-ski' }
    };
    // the one to do next (the first of these that fits)
    const next = lines.spin ? 'spin' : !raced && lines.race ? 'race' : day && !day.tries ? 'day'
        : !week.done && week.now >= week.goal * 0.6 ? 'week' : lines.race ? 'race' : 'week';
    if (next !== 'week') lines.week = null;

    const html = (line: Line, isNext: boolean) => `
        <div class="hub-line${isNext ? ' next' : ''}">
            <button class="hub-do" data-action="${line.action}"${line.extra ?? ''}>
                <span class="hub-heading">${line.what}</span>
                <span class="hub-text"><span class="hub-big">${line.big}</span><span class="hub-small">${line.small}</span></span>
                <span class="hub-arrow">›</span>
            </button>${line.more ?? ''}
        </div>`;
    const order = [next, 'race', 'day'] as const;
    const opening = nextOpening();
    const offers = sponsors.free > 0 ? sponsors.offers : 0;
    return `
        <div class="hub-you">
            <div class="hub-name">${escape(me.name ? me.name.toUpperCase() : raceName())} <span>${flag(me.nation)} ${me.nation} · LEVEL ${level.level} ${level.title.toUpperCase()}</span></div>
            <div class="hub-money">${formatChf(career.chf)}</div>
        </div>
        <div class="career-bar"><span style="width:${Math.round(level.progress * 100)}%"></span></div>
        ${opening ? `<div class="career-opening">LEVEL ${opening.level} OPENS: ${opening.names.toUpperCase()}</div>` : ''}
        <button class="hub-ski" data-action="hub-ski">SKI</button>
        ${order.filter((k, i) => lines[k] && order.indexOf(k) === i).map((k, i) => html(lines[k]!, i === 0)).join('')}
        ${html({ what: 'CAREER', big: 'SEASON, GOALS AND YOUR SKIER', small: offers ? `<b class="hub-gold">${offers} sponsor offer${offers > 1 ? 's' : ''} waiting</b>` : 'Standings, sponsors, gear and homes.', action: 'career' }, false)}`;
});

// ---------- ON THE CAREER PAGE, UNDER RACES ----------

// The rival in your way
function rivalCard(): string {
    const rival = rivalSummary();
    if (!rival) return '';
    const r = rival.rival;
    const status = rival.settled ? 'RIVALRY SETTLED ✓' : `GRUDGE MATCH: ${r.grudge.title} ${disciplineName(r.grudge.discipline).toUpperCase()} (3 AT ITS START)`;
    return `
        <div class="hub-card">
            <div class="hub-heading">YOUR RIVAL</div>
            <div class="hub-big">${r.name.toUpperCase()} <span class="hub-small">${flag(r.nation)} ${r.nation}</span></div>
            <div class="hub-small">${r.style}</div>
            <div class="hub-small hub-gold">HEAD TO HEAD ${rival.won}–${rival.lost} · ${status}</div>
        </div>`;
}

// How hard the racing is (in the pause menu's RACING tab too)
function difficultyCard(): string {
    const level = levelOf(career.reputation).level;
    const buttons = (Object.keys(DIFFICULTY) as (keyof typeof DIFFICULTY)[]).map(k =>
        `<button data-option="${k}" class="${settings.raceDifficulty === k ? 'selected' : ''}">${DIFFICULTY[k].label.toUpperCase()}</button>`).join('');
    const d = DIFFICULTY[settings.raceDifficulty] ?? DIFFICULTY.normal;
    return `
        <div class="hub-card">
            <div class="hub-heading">RACE DIFFICULTY</div>
            <div class="segmented hub-difficulty" data-choice="raceDifficulty">${buttons}</div>
            ${level > TOP_RACE_LEVEL ? `<div class="hub-small hub-gold">ELITE LEVEL ${level}: THE WORLD CUP FIELD IS ${(ELITE_PACE * (level - TOP_RACE_LEVEL) * 100).toFixed(1)}% FASTER AGAINST YOU</div>` : ''}
            <div class="hub-small">The other racers ${d.time === 1 ? 'at their usual pace' : `${Math.round(Math.abs(1 - d.time) * 100)}% ${d.time < 1 ? 'faster' : 'slower'}`} · prizes ×${d.pay}</div>
        </div>`;
}

registerRating(() => `<div class="menu-section">${difficultyCard()}${rivalCard()}</div>`, 'races');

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
