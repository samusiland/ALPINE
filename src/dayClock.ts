// --------------------------------------------------
// THE TIME OF DAY
// The mountain's clock: the game starts at 9:00 in the morning, and time
// runs 12 times faster than real time (a ski day from 8:30 to 16:30 takes
// about 40 minutes), or as the pause menu sets it.
//
// Where the sun is follows the real sun over Zermatt on today's date:
// in December it rises at about 8:00 and climbs only ~21° above the
// horizon by noon; in March it's much higher. (The local clock is Swiss
// winter time, CET.)
// --------------------------------------------------

import { settings } from './settings';

export type TimeSpeed = 'stopped' | 'normal' | 'fast';
export const TIME_SPEEDS: Record<TimeSpeed, number> = { stopped: 0, normal: 12, fast: 60 };

const START = 9 * 60;                   // minutes after midnight when you start
const LATITUDE = 46.02, LONGITUDE = 7.75;   // Zermatt
const CET = 1;                          // hours ahead of UTC (winter)

let total = START;                      // minutes since midnight of the first day (keeps counting)
let minutes = START;                    // the clock: minutes after midnight (0..1440)
let jumped = 0;                         // counts jumps (skipping ahead): lighting redoes everything

// Held at one time of day (the Run of the Day: the same light and snow for
// everyone); let go (null), your own clock carries on from where it was
let held: { total: number; minutes: number } | null = null;
export function holdClock(at: number | null) {
    if (at === null) {
        if (!held) return;
        total = held.total;
        minutes = held.minutes;
        held = null;
    } else {
        held ??= { total, minutes };
        total = Math.floor(held.total / 1440) * 1440 + at;
        minutes = at;
    }
    jumped++;
}
// Work something out as it would be with the clock held at a time of day
// (the clock itself, and the light, don't notice)
export function asIfHeldAt<T>(at: number, work: () => T): T {
    const before = { total, minutes, held };
    held ??= { total, minutes };
    total = Math.floor(total / 1440) * 1440 + at;
    minutes = at;
    try {
        return work();
    } finally {
        ({ total, minutes, held } = before);
    }
}
export function clockHeld(): boolean {
    return !!held;
}

// Today's date. (While the clock is held: the date in UTC, the same moment
// all over the world, so the Run of the Day has the same sun and snow
// for everyone)
export function dateToday(): { year: number; month: number; day: number } {
    const now = new Date();
    return held ? { year: now.getUTCFullYear(), month: now.getUTCMonth(), day: now.getUTCDate() }
        : { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
}

export function advanceClock(dt: number) {
    if (held) return;
    const speed = TIME_SPEEDS[settings.timeSpeed] ?? TIME_SPEEDS.normal;
    total += dt * speed / 60;
    minutes = total % 1440;
}

// Minutes since the first midnight (doesn't go back to 0 at midnight)
export function clockTotal(): number {
    return total;
}

export function clockMinutes(): number {
    return minutes;
}

// Jump to a time (skipping ahead: the light is worked out again)
export function setClock(to: number) {
    if (held) return;                   // (a held clock stays: see holdClock)
    const target = ((to % 1440) + 1440) % 1440;
    total += (target - minutes + 1440) % 1440;     // (forwards: to that time today, or tomorrow)
    minutes = total % 1440;
    jumped++;
}

export function clockJumps(): number {
    return jumped;
}

export function formatClock(at = minutes): string {
    const m = Math.floor(at) % 1440;
    return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

// ---------- THE SUN ----------

// Elevation (degrees above the horizon) and azimuth (degrees from north,
// clockwise) of the sun at a time on today's date: the usual
// astronomer's formulas (good to a fraction of a degree)
export function sunAt(at = minutes): { elevation: number; azimuth: number } {
    const now = dateToday();
    const start = Date.UTC(now.year, 0, 0);
    const day = Math.floor((Date.UTC(now.year, now.month, now.day) - start) / 86400000);
    const rad = Math.PI / 180;
    const declination = -23.44 * Math.cos(2 * Math.PI / 365 * (day + 10));
    const b = 2 * Math.PI / 365 * (day - 81);
    const equationOfTime = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);     // minutes
    // the sun's own time here: the clock, moved for the longitude and the season
    const solar = at - CET * 60 + LONGITUDE * 4 + equationOfTime;
    const hourAngle = (solar / 60 - 12) * 15 * rad;
    const lat = LATITUDE * rad, dec = declination * rad;
    const sinElevation = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hourAngle);
    const elevation = Math.asin(sinElevation) / rad;
    const azimuth = (Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) / rad + 180 + 360) % 360;
    return { elevation, azimuth };
}

// The direction towards the sun in the game's axes (x east, y up, z south)
export function sunDirection(at = minutes): [number, number, number] {
    const { elevation, azimuth } = sunAt(at);
    const e = elevation * Math.PI / 180, a = azimuth * Math.PI / 180;
    return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

// ---------- THE MOON ----------

// Where the moon is (degrees, as sunAt) and how much of it is lit (0 new
// .. 1 full), for the game's time: today's date, plus the nights that
// have passed in the game. The usual low-precision formulas (good to
// about a degree): the moon's mean longitude, anomaly and distance from
// its node, the biggest wobble of each, then from the ecliptic to the
// sky over Zermatt.
export function moonAt(at = total): { elevation: number; azimuth: number; lit: number; waxing: boolean } {
    const rad = Math.PI / 180;
    const now = new Date();
    const midnight = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const utc = midnight + (at - CET * 60) * 60000;
    const d = (utc - Date.UTC(2000, 0, 1, 12)) / 86400000;          // days since J2000
    const L = 218.316 + 13.176396 * d, M = 134.963 + 13.064993 * d, F = 93.272 + 13.229350 * d;
    const lambda = (L + 6.289 * Math.sin(M * rad)) * rad;            // ecliptic longitude
    const beta = 5.128 * Math.sin(F * rad) * rad;                      // ...and latitude
    const eps = 23.4397 * rad;
    const ra = Math.atan2(Math.sin(lambda) * Math.cos(eps) - Math.tan(beta) * Math.sin(eps), Math.cos(lambda));
    const dec = Math.asin(Math.sin(beta) * Math.cos(eps) + Math.cos(beta) * Math.sin(eps) * Math.sin(lambda));
    const sidereal = (280.16 + 360.9856235 * d + LONGITUDE) * rad;
    const hourAngle = sidereal - ra;
    const lat = LATITUDE * rad;
    const elevation = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hourAngle)) / rad;
    const azimuth = (Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat)) / rad + 180 + 360) % 360;
    // the phase: how far the moon is round from the sun
    const sunM = (357.529 + 0.98560028 * d) * rad;
    const sunL = 280.459 + 0.98564736 * d + 1.915 * Math.sin(sunM) + 0.02 * Math.sin(2 * sunM);
    const elongation = (lambda / rad - sunL) * rad;
    return { elevation, azimuth, lit: (1 - Math.cos(elongation)) / 2, waxing: Math.sin(elongation) > 0 };
}

// The direction towards the moon in the game's axes (x east, y up, z south)
export function moonDirection(at = total): [number, number, number] {
    const { elevation, azimuth } = moonAt(at);
    const e = elevation * Math.PI / 180, a = azimuth * Math.PI / 180;
    return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

// Where a star is (right ascension, declination, in degrees) at this
// time, in the game's axes (x east, y up, z south): the sky turning
// round the pole above Zermatt, as for the moon above
export function starDirection(ra: number, dec: number, at = total): [number, number, number] {
    const rad = Math.PI / 180;
    const now = new Date();
    const midnight = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const d = (midnight + (at - CET * 60) * 60000 - Date.UTC(2000, 0, 1, 12)) / 86400000;
    const hourAngle = (280.16 + 360.9856235 * d + LONGITUDE - ra) * rad;
    const lat = LATITUDE * rad, de = dec * rad;
    const elevation = Math.asin(Math.sin(lat) * Math.sin(de) + Math.cos(lat) * Math.cos(de) * Math.cos(hourAngle));
    const azimuth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat) - Math.tan(de) * Math.cos(lat)) + Math.PI;
    return [Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)];
}
