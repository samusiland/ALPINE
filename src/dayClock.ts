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

export function advanceClock(dt: number) {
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
    const now = new Date();
    const start = Date.UTC(now.getFullYear(), 0, 0);
    const day = Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - start) / 86400000);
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
