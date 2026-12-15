import { clockMinutes, formatClock } from '../dayClock';

// --------------------------------------------------
// LIFT OPENING HOURS
// Close to the real winter timetable (a little simplified):
//   Zermatt's lifts            8:30 – 16:30
//   glacier lifts (high up)    8:30 – 16:00 (the wind and cold up there)
//   the Italian lifts          8:45 – 16:30
//   back over the border       last ride 15:45 (so you're home before closing)
//   the Gornergrat railway     7:00 – 20:00 (it runs into the evening)
//   funiculars                 8:00 – 18:00
// --------------------------------------------------

export interface Hours { open: number; close: number }   // minutes after midnight

const H = (h: number, m = 0) => h * 60 + m;

// The lifts from Italy back up to the border (the way home to Zermatt)
const BACK_OVER = ['FUNIVIA DEL PLATEAU ROSA', 'CIME BIANCHE LAGHI'];

export function liftHours(name: string, italian: boolean, topAltitude: number): Hours {
    const upper = name.toUpperCase();
    if (BACK_OVER.some(n => upper.startsWith(n))) return { open: H(8, 45), close: H(15, 45) };
    if (italian) return { open: H(8, 45), close: H(16, 30) };
    if (topAltitude > 3300) return { open: H(8, 30), close: H(16) };
    return { open: H(8, 30), close: H(16, 30) };
}

export function railwayHours(kind: 'rack' | 'funicular'): Hours {
    return kind === 'rack' ? { open: H(7), close: H(20) } : { open: H(8), close: H(18) };
}

export function isOpen(hours: Hours, at = clockMinutes()): boolean {
    return at >= hours.open && at < hours.close;
}

// What to show at a closed lift
export function closedHint(name: string, hours: Hours, at = clockMinutes()): string {
    return at < hours.open
        ? `${name} · CLOSED · OPENS AT ${formatClock(hours.open)}`
        : `${name} · CLOSED FOR THE DAY (LAST RIDE ${formatClock(hours.close)}) · OPENS AT ${formatClock(hours.open)}`;
}

// How busy the slopes are at a time (0..1): a few early birds before the
// lifts open, everyone from 9:00, the last ones down after closing, and
// nobody at night. The ski school: 9:30 to 15:30.
export function slopeCrowd(at = clockMinutes()): { crowd: number; classes: number } {
    const ramp = (a: number, b: number) => Math.max(0, Math.min(1, (at - a) / (b - a)));
    const crowd = Math.max(0.0, 0.1 + 0.9 * ramp(H(8, 15), H(9, 15))) * (1 - ramp(H(16, 15), H(17, 30))) * (at >= H(7, 30) ? 1 : 0);
    const classes = at >= H(9, 30) && at < H(15, 30) ? 1 : 0;
    return { crowd, classes };
}
