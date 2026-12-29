import { settings, type Weather } from './settings';
import { applyWeather } from './weather';
import { clockTotal, clockMinutes, formatClock } from './dayClock';

// --------------------------------------------------
// THE WEATHER CHANGES BY ITSELF
// As in the real mountains, the weather comes in spells of a few hours,
// each following from the last: a clear morning may cloud over in the
// afternoon, cloud may turn to snow (more likely at night), snow may
// turn into a storm or clear away. It's planned ahead in 3-hour spells
// (so skipping ahead in the menu meets the same weather).
//
// Snow piles up while it snows (about 1.5 cm an hour, 3 in a storm).
// Fresh snow settles over a couple of days. It matters:
//   - it covers the old ski tracks
//   - off the pistes the powder is deeper (you sink in more)
//   - it raises the avalanche danger (avalanche.ts)
//   - after a snowy night: a POWDER DAY (resortGame.ts)
// --------------------------------------------------

const SPELL = 180;                  // minutes per spell
const SNOW_RATE: Record<Weather, number> = { clear: 0, cloudy: 0, snowing: 1.5, blizzard: 3 };   // cm per hour
const SETTLING = 2 * 1440;          // game minutes for fresh snow to settle to about a third
const TRACKS_COVERED = 4;           // cm of new snow hides the old ski tracks

// What follows what: by day, and at night (when snow is more likely)
const NEXT: Record<Weather, { day: [Weather, number][]; night: [Weather, number][] }> = {
    clear: { day: [['clear', 0.72], ['cloudy', 0.28]], night: [['clear', 0.6], ['cloudy', 0.3], ['snowing', 0.1]] },
    cloudy: { day: [['clear', 0.3], ['cloudy', 0.45], ['snowing', 0.25]], night: [['clear', 0.15], ['cloudy', 0.35], ['snowing', 0.5]] },
    snowing: { day: [['clear', 0.12], ['cloudy', 0.38], ['snowing', 0.4], ['blizzard', 0.1]], night: [['cloudy', 0.2], ['snowing', 0.62], ['blizzard', 0.18]] },
    blizzard: { day: [['cloudy', 0.15], ['snowing', 0.6], ['blizzard', 0.25]], night: [['snowing', 0.65], ['blizzard', 0.35]] }
};

const spells: Weather[] = [];
let seed = (Math.random() * 2 ** 31) >>> 0;

function random(): number {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// The weather of spell i (counted in 3-hour spells from the first midnight)
function spell(i: number): Weather {
    if (i < 0) return 'clear';
    while (spells.length <= i) {
        const n = spells.length;
        // (the first day is always sunny, to its sunset: a good first impression)
        if (n <= 5) { spells.push('clear'); continue; }
        const hour = (n * 3) % 24;
        const night = hour >= 18 || hour < 6;
        const options = NEXT[spells[n - 1]][night ? 'night' : 'day'];
        let r = random();
        let pick = options[options.length - 1][0];
        for (const [w, p] of options) { if (r < p) { pick = w; break; } r -= p; }
        spells.push(pick);
    }
    return spells[i];
}

// Fixed weather and fresh snow (the Run of the Day); null: the real cycle
let fixed: { weather: Weather; fresh: number } | null = null;
export function holdWeather(to: { weather: Weather; fresh: number } | null) {
    fixed = to;
}
export function asIfWeather<T>(is: { weather: Weather; fresh: number }, work: () => T): T {
    const before = fixed;
    fixed = is;
    try { return work(); } finally { fixed = before; }
}
export function weatherHeld(): boolean {
    return !!fixed;
}

export function weatherAt(total = clockTotal()): Weather {
    if (fixed) return fixed.weather;
    return spell(Math.floor(total / SPELL));
}

// ---------- FRESH SNOW ----------

let fresh = 0;                      // cm of fresh, unsettled snow
let sinceMorning = 0;               // cm fallen since the last morning (for the powder day)
let sinceTracks = 0;                // cm since the ski tracks were last covered
let last = -1;                      // the clock when last counted

export function freshSnow(): number {
    return fixed ? fixed.fresh : fresh;
}

// How much deeper the powder is than usual (1 = usual)
export function powderDepth(): number {
    return 1 + Math.min(1.5, freshSnow() / 30);
}

// Every frame (in the resort): the weather of now, and the snow fallen.
// Returns true when enough new snow has covered the old tracks.
export function updateWeatherCycle(): boolean {
    const now = clockTotal();
    if (fixed) {
        // (nothing is counted while it's held)
        if (settings.weather !== fixed.weather) { settings.weather = fixed.weather; applyWeather(); }
        return false;
    }
    if (last < 0) last = now;
    // count the snow over the time passed (also over a skip ahead), spell by spell
    let t = last;
    while (t < now) {
        const end = Math.min(now, (Math.floor(t / SPELL) + 1) * SPELL);
        const minutes = end - t;
        const snow = SNOW_RATE[weatherAt(t)] * minutes / 60;
        fresh = fresh * Math.exp(-minutes / SETTLING) + snow;
        sinceMorning += snow;
        sinceTracks += snow;
        t = end;
    }
    last = now;

    const weather = weatherAt(now);
    if (settings.weather !== weather) {
        settings.weather = weather;
        applyWeather();
    }
    if (sinceTracks >= TRACKS_COVERED) {
        sinceTracks = 0;
        return true;
    }
    return false;
}

// cm fallen since the snowcats last groomed the pistes (lying on top of them)
export function snowSinceGrooming(): number {
    if (fixed) return fixed.fresh;
    return sinceMorning;
}

// A new morning: how much snow fell since the last one (and start counting again)
export function takeOvernightSnow(): number {
    const cm = sinceMorning;
    sinceMorning = 0;
    sinceTracks = 0;
    return cm;
}

// ---------- THE REPORT (pause menu) ----------

const NAMES: Record<Weather, string> = { clear: 'Clear', cloudy: 'Cloudy', snowing: 'Snowing', blizzard: 'Blizzard' };

// The weather now and how it changes in the next twelve hours
export function forecast(): { now: Weather; changes: { at: string; weather: Weather }[] } {
    const now = clockTotal();
    const current = weatherAt(now);
    const changes: { at: string; weather: Weather }[] = [];
    let was = current;
    for (let k = 1; k <= 4; k++) {
        const start = (Math.floor(now / SPELL) + k) * SPELL;
        const w = weatherAt(start);
        if (w !== was) changes.push({ at: formatClock(start % 1440), weather: w });
        was = w;
    }
    return { now: current, changes };
}

export function weatherName(w: Weather): string {
    return NAMES[w];
}

export function nowLabel(): string {
    return formatClock(clockMinutes());
}
