import { clockMinutes, clockTotal, dateToday, sunDirection } from './dayClock';
import { weatherAt, freshSnow, snowSinceGrooming, weatherHeld } from './weatherCycle';
import { surfaceHeight, offPisteAmount, pisteAt, mogulAt } from './world/ground';
import { SimplexNoise } from './world/noise';
import type { Weather } from './settings';

// --------------------------------------------------
// THE SNOW THROUGH THE DAY
// The snow on a real mountain is never the same twice. It follows the
// temperature and the sun, and the skiers:
//   - first thing, after the snowcats: CORDUROY, firm and grippy
//   - it gets skied off as the lifts run: HARD-PACKED, and on cold days
//     scraped ICE where everyone turns on the steep bits
//   - where the sun shines on the slope (and it's warm enough) the top
//     softens into SPRING SNOW, and late on a warm afternoon into SLUSH
//     (slow, sticky, heavy)
//   - when it cools in the evening the wet snow freezes hard: ICE
//   - snow falling on the piste: NEW SNOW (slower, softer, less bite)
//   - off the pistes: POWDER, or SUN CRUST where the sun melted it and
//     it froze again
// The temperature is about Zermatt's for the month (cooler higher up,
// 6.5 °C per km), warmest at half past two, coldest at seven; the sun is
// the real sun for the date, and a slope facing it warms up far more
// than one in the shade.
// --------------------------------------------------

export type SnowKind = 'corduroy' | 'hardpack' | 'ice' | 'spring' | 'slush' | 'newSnow' | 'powder' | 'crust';

export interface SnowHere {
    kind: SnowKind;
    label: string;
    friction: number;       // times the groomed snow's own friction (1 = corduroy)
    grip: number;           // times the edges' grip (1 = corduroy)
    drag: number;           // extra drag × speed² (wet slush sucks at the bases)
    ice: number;            // 0..1: how hard and icy (the sound and the spray)
    wet: number;            // 0..1: how wet and slushy
    crust: number;          // 0..1 off piste: the powder is frozen over
}

const NEUTRAL: SnowHere = { kind: 'corduroy', label: '', friction: 1, grip: 1, drag: 0, ice: 0, wet: 0, crust: 0 };

// Zermatt (about 1,620 m): the usual lowest and highest temperature of
// each month's days, °C
const MONTHS: [number, number][] = [
    [-8, 1], [-8, 3], [-5, 6], [-1, 10], [3, 15], [6, 19],
    [8, 22], [8, 21], [5, 17], [1, 12], [-4, 5], [-7, 1]
];
const VILLAGE = 1620;
const LAPSE = 6.5 / 1000;           // °C colder per metre up
const COLDEST = 7 * 60, WARMEST = 14 * 60 + 30;
const SUN_WARMING = 8;              // °C the full sun on a slope facing it adds to the snow
const CLARITY: Record<Weather, number> = { clear: 1, cloudy: 0.25, snowing: 0.05, blizzard: 0 };
const LIFTS_OPEN = 8 * 60 + 30;
const SKIED_OFF = 5 * 60;           // minutes of skiing until the corduroy is gone
const GROOMED = 6 * 60 + 30;        // when the snowcats are done

// How skied-off the pistes are, 0 fresh corduroy .. 1 skied off: the
// lifts have been running for a while (and stay so until the snowcats
// have been out in the night)
export function pisteWear(minuteOfDay = clockMinutes()): number {
    const sinceGroomed = (minuteOfDay - GROOMED + 1440) % 1440;
    return minuteOfDay >= LIFTS_OPEN ? Math.min(1, (minuteOfDay - LIFTS_OPEN) / SKIED_OFF) : (sinceGroomed > 10 * 60 ? 1 : 0);
}

// Where a snowcat has groomed this evening, 0..1 (resort/groomMap.ts)
let groomedHere: (x: number, z: number) => number = () => 0;
export function registerGroomedHere(find: (x: number, z: number) => number) { groomedHere = find; }

let enabled = false;
let altitudeOffset = 0;
const patches = new SimplexNoise(9127);

// On in the resort (the real mountain, with real heights); the classic
// mountain keeps its plain snow
export function enableSnowConditions(on: boolean, offset = 0) {
    enabled = on;
    altitudeOffset = offset;
    cacheAt = -1;
}

function air(altitude: number, at: number, weather: Weather): number {
    const [low, high] = MONTHS[dateToday().month];
    const m = ((at % 1440) + 1440) % 1440;
    // warming from 7:00 to 14:30, cooling from then till 7:00 the next day
    let t: number;
    if (m >= COLDEST && m <= WARMEST) t = (m - COLDEST) / (WARMEST - COLDEST);
    else t = 1 - (((m - WARMEST) + 1440) % 1440) / (1440 - (WARMEST - COLDEST));
    const shape = 0.5 - 0.5 * Math.cos(Math.PI * t);
    // (under cloud the days are cooler and the nights warmer)
    const range = weather === 'clear' ? 1 : 0.45;
    const mid = (low + high) / 2;
    return mid + (low - mid + (high - low) * shape) * range - (altitude - VILLAGE) * LAPSE;
}

// How warm the snow's top is: the air, plus the sun on the slope
function warmth(altitude: number, normal: [number, number, number], total: number): number {
    const weather = weatherAt(total);
    const sun = sunDirection(((total % 1440) + 1440) % 1440);
    const facing = Math.max(0, normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2]);
    const up = sun[1] > 0 ? Math.min(1, sun[1] * 4) : 0;
    return air(altitude, total, weather) + SUN_WARMING * CLARITY[weather] * facing * up;
}

// The snow takes a while to warm up and cool down: the last hour and a half
function lagged(altitude: number, normal: [number, number, number], total: number): number {
    return 0.45 * warmth(altitude, normal, total - 20) + 0.35 * warmth(altitude, normal, total - 55) + 0.2 * warmth(altitude, normal, total - 90);
}

const smooth = (a: number, b: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

// (worked out a few times a second, and again when you've moved a bit)
let cache: SnowHere = NEUTRAL;
let cacheAt = -1, cacheX = 0, cacheZ = 0;

export function snowHere(x: number, z: number): SnowHere {
    if (!enabled) return NEUTRAL;
    const now = clockTotal();
    if (cacheAt >= 0 && Math.abs(now - cacheAt) < 0.05 && Math.abs(x - cacheX) + Math.abs(z - cacheZ) < 3) return cache;
    cacheAt = now; cacheX = x; cacheZ = z;
    cache = work(x, z, now);
    return cache;
}

// How much slower than usual the snow is along a line, right now: 0 on
// groomed winter snow, about 1 under 9 cm of new snow, 2 or more in slush
export function slowSnowAlong(line: [number, number][]): number {
    if (!line.length) return 0;
    const now = clockTotal();
    let friction = 0, drag = 0, n = 0;
    for (let i = 0; i < line.length; i += 4, n++) {
        const s = work(line[i][0], line[i][1], now);
        friction += s.friction;
        drag += s.drag;
    }
    return Math.max(0, Math.min(3, 0.5 * (friction / n - 0.925) / 0.44 + 0.5 * drag / n / 0.001));
}

function work(x: number, z: number, now: number): SnowHere {
    const y = surfaceHeight(x, z);
    const altitude = y + altitudeOffset;
    const dx = (surfaceHeight(x + 3, z) - surfaceHeight(x - 3, z)) / 6;
    const dz = (surfaceHeight(x, z + 3) - surfaceHeight(x, z - 3)) / 6;
    const n = Math.hypot(dx, 1, dz);
    const normal: [number, number, number] = [-dx / n, 1 / n, -dz / n];
    const steep = Math.atan(Math.hypot(dx, dz)) * 180 / Math.PI;

    // soft: 0 frozen hard .. ~0.4 spring snow .. 1 slush
    const soft = smooth(-1, 7, lagged(altitude, normal, now));
    // Was it soft earlier and has frozen since? (since the snowcats last
    // groomed it, on a piste: they chop the old crust up)
    const minuteOfDay = clockMinutes();
    const sinceGroomed = (minuteOfDay - GROOMED + 1440) % 1440;
    let peak = 0, peakPiste = 0;
    for (let back = 60; back <= 16 * 60; back += 60) {
        const then = smooth(-1, 7, lagged(altitude, normal, now - back));
        peak = Math.max(peak, then);
        if (back <= sinceGroomed) peakPiste = Math.max(peakPiste, then);
    }
    const offPiste = offPisteAmount(x, z);
    const piste = pisteAt(x, z);
    const refrozen = (p: number) => p * smooth(0.25, 0, soft) * 0.9;

    const fresh = freshSnow();
    // patches about ten metres across: ice here, loose snow there
    const patch = 0.5 + 0.5 * patches.noise(x / 11, z / 11);

    // ---- off the pistes ----
    if (offPiste > 0.6 || !piste) {
        // (a few centimetres of new snow cover the crust)
        const crust = refrozen(peak) * smooth(6, 0, fresh);
        const wet = soft > 0.6 ? smooth(0.6, 1, soft) : 0;
        if (crust > 0.35) return { kind: 'crust', label: 'SUN CRUST', friction: 1 - 0.2 * crust, grip: 1 - 0.45 * crust, drag: 0, ice: crust * 0.8, wet: 0, crust };
        if (wet > 0.3) return { kind: 'slush', label: 'WET HEAVY SNOW', friction: 1 + 1.2 * wet, grip: 1 - 0.15 * wet, drag: 0.002 * wet, ice: 0, wet, crust: 0 };
        return { kind: 'powder', label: fresh > 10 ? 'DEEP POWDER' : 'POWDER', friction: 1, grip: 1, drag: 0, ice: 0, wet: 0, crust: 0 };
    }

    // ---- on a piste ----
    // how skied-off it is: the lifts have been running for a while
    // (behind a snowcat this evening: fresh again)
    const groomed = weatherHeld() ? 0 : groomedHere(x, z);      // (the Run of the Day: the same snow for everyone)
    // (moguls are never fresh: skied all day, never groomed)
    const moguls = mogulAt(x, z);
    const skiing = Math.max(pisteWear(minuteOfDay) * (1 - groomed), moguls);
    const corduroy = 1 - skiing;
    // scraped to ice where everyone turns: steep, cold, here and there
    const scraped = skiing * smooth(16, 30, steep) * smooth(0.45, 0.75, patch) * smooth(0.35, 0, soft);
    // froze after being soft (the evening, before the groomers)
    const frozen = refrozen(peakPiste) * (1 - groomed);
    const ice = Math.min(1, Math.max(scraped, frozen));
    // the snow falling today lies on top
    const layer = smooth(0, 12, snowSinceGrooming());
    const wet = smooth(0.62, 1, soft);
    const spring = smooth(0.15, 0.45, soft) * (1 - wet);

    let kind: SnowKind, label: string;
    if (layer > 0.3) { kind = 'newSnow'; label = 'NEW SNOW ON THE PISTE'; }
    else if (moguls > 0.4) { kind = 'hardpack'; label = 'MOGULS'; }
    else if (ice > 0.45) { kind = 'ice'; label = frozen > scraped ? 'ICY · FROZEN OVERNIGHT' : 'ICY PATCHES'; }
    else if (wet > 0.35) { kind = 'slush'; label = 'SLUSH'; }
    else if (spring > 0.4) { kind = 'spring'; label = 'SPRING SNOW'; }
    else if (corduroy > 0.4) { kind = 'corduroy'; label = 'FRESH CORDUROY'; }
    else { kind = 'hardpack'; label = 'HARD-PACKED'; }

    // How it skis. (Corduroy is the game's usual snow: 1, 1.)
    const hard = (1 - corduroy) * smooth(0.3, 0, soft);           // skied-off and cold: firm, fast, less bite
    let friction = 1 - 0.12 * hard - 0.32 * ice + 0.12 * spring + 1.7 * wet;
    let grip = 1 + 0.08 * corduroy - 0.12 * hard - 0.55 * ice + 0.04 * spring - 0.28 * wet;
    let drag = 0.0015 * wet;
    if (layer > 0) {
        friction = friction * (1 - layer) + 1.45 * layer;
        grip = grip * (1 - layer) + 0.86 * layer;
        drag = drag * (1 - layer) + 0.0012 * layer;
    }
    return { kind, label, friction, grip, drag, ice: ice * (1 - layer), wet: wet * (1 - layer), crust: 0 };
}
