// --------------------------------------------------
// HOW FAST IS A DECENT RUN?
// For each race course: the time of a decent, clean run on rental skis,
// as a share of the simple model's perfect run (`ideal` in
// resortRaces.ts). Measured by an automatic skier with a normal
// person's reactions, through all the gates, with the game's own physics
// (December 2026). The model is well off on some courses, which made
// their races impossible to lose.
// --------------------------------------------------

const MEASURED: Record<string, number> = {
    'gs-22462843': 1.04,
    'gs-30833747': 1.02,
    'gs-23400217': 1.05,
    'gs-23399485': 1.02,
    'gs-1461646632': 0.93,
    'gs-93486891': 1.02,
    'gs-32206497': 1.02,
    'gs-30833441': 1.06,
    'gs-30833432': 0.98,
    'slalom-28542021': 0.77,
    'slalom-49884627': 0.76,
    'slalom-263293781': 0.77,
    'slalom-155880358': 0.8,
    'slalom-95750739': 0.76,
    'superg-22941642': 0.92,
    'superg-86429062': 0.99,
    'superg-30833002': 1.04,
    'superg-23398590': 0.93,
    'superg-29917614': 0.99,
    'superg-57871629': 0.93,
    'downhill-95750691': 0.93,
    'downhill-22941632': 0.97,
    'downhill-57372031': 0.74,
    'downhill-32201529': 0.88,
    'downhill-296199299': 1,
};

// (a course that isn't in the list: the usual for its discipline)
const USUAL: Record<string, number> = { slalom: 0.78, gs: 1, superg: 0.94, downhill: 0.96 };

// Slow snow (new snow on the piste, slush): how much longer that run takes,
// per unit of slowSnowAlong (snowConditions.ts; 1 = 9 cm of new snow).
// Measured with the same skier, on the same courses, in both.
const IN_SLOW_SNOW: Record<string, number> = { slalom: 0.08, gs: 0.05, superg: 0.065, downhill: 0.065 };

export function slowSnowFactor(discipline: string, slowness: number): number {
    return 1 + (IN_SLOW_SNOW[discipline] ?? 0.06) * slowness;
}

export function decentRun(raceId: string, discipline: string): number {
    return MEASURED[raceId] ?? USUAL[discipline] ?? 1;
}
