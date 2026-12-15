// --------------------------------------------------
// THINGS YOU CAN WALK ON (besides the ground)
// Station platforms and their stairs: on foot you climb the steps and
// stand on top. Each is a flat rectangle (or a gentle slope along its
// length), its height known at both ends.
//   - you can step up onto one a little higher than your feet (a stair)
//   - anything higher is a wall: you stop at it
//   - you don't walk off a high edge (down onto the track): you stop
// Skiing, they stay solid (obstacles.ts).
// --------------------------------------------------

export interface Deck {
    x: number; z: number;           // the middle
    ax: number; az: number;         // along (unit)
    half: number;                   // half its length
    width: number;                  // half its width
    y0: number; y1: number;         // height at its start (-half) and end (+half)
    tag?: string;                   // what it is (a platform: which station)
}

export const STEP_UP = 0.4;         // the highest step you take without stairs
const CELL = 32;
const grid = new Map<string, Deck[]>();
const key = (cx: number, cz: number) => `${cx},${cz}`;

// A rectangle from (x0, z0) to (x1, z1) along its middle, `width` metres
// either side, at height y0 .. y1
export function addDeck(x0: number, z0: number, y0: number, x1: number, z1: number, y1: number, width: number, tag?: string): Deck {
    const length = Math.hypot(x1 - x0, z1 - z0) || 0.001;
    const deck: Deck = {
        x: (x0 + x1) / 2, z: (z0 + z1) / 2, ax: (x1 - x0) / length, az: (z1 - z0) / length,
        half: length / 2, width, y0, y1, tag
    };
    const reach = deck.half + width;
    for (let cx = Math.floor((deck.x - reach) / CELL); cx <= Math.floor((deck.x + reach) / CELL); cx++) {
        for (let cz = Math.floor((deck.z - reach) / CELL); cz <= Math.floor((deck.z + reach) / CELL); cz++) {
            const list = grid.get(key(cx, cz));
            if (list) list.push(deck); else grid.set(key(cx, cz), [deck]);
        }
    }
    return deck;
}

// The decks over this point, with their height there
function decksAt(x: number, z: number): { deck: Deck; y: number }[] {
    const list = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return [];
    const out: { deck: Deck; y: number }[] = [];
    for (const d of list) {
        const dx = x - d.x, dz = z - d.z;
        const along = dx * d.ax + dz * d.az;
        const across = -dx * d.az + dz * d.ax;
        if (Math.abs(along) > d.half || Math.abs(across) > d.width) continue;
        const t = (along + d.half) / (2 * d.half);
        out.push({ deck: d, y: d.y0 + (d.y1 - d.y0) * t });
    }
    return out;
}

// Where you'd stand at (x, z), on foot, coming from height `from`:
//   - y: the deck you step onto (or the ground)
//   - deck: which one (null: the ground)
//   - blocked: a wall (too high to step up), or a drop too deep to step down
export function standAt(x: number, z: number, ground: number, from: number, onDeck: boolean): { y: number; deck: Deck | null; blocked: boolean } {
    let y = ground, deck: Deck | null = null, blocked = false, top = -Infinity;
    for (const hit of decksAt(x, z)) {
        if (hit.y > from + STEP_UP) { blocked = true; continue; }
        // (one level with the snow, or a little under it, still counts:
        // you're on the platform)
        if (hit.y > top && hit.y > ground - 0.6) { top = hit.y; deck = hit.deck; y = Math.max(ground, hit.y); }
    }
    // (off a platform's edge, onto the track far below: no)
    if (onDeck && from - y > STEP_UP * 1.5) blocked = true;
    return { y, deck, blocked };
}
