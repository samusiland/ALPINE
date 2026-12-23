// --------------------------------------------------
// REAL SKI RESORT DATA
//
// A resort is loaded from real-world data:
//   - the ground: a height map from satellite elevation data
//   - everything else (pistes, lifts, forests, buildings...): from
//     OpenStreetMap, the free world map anyone can edit
//
// Positions are in metres on a flat map centred on the resort:
//   x = metres east, z = metres SOUTH (so +z is "down the map"),
//   y = height above sea level.
// --------------------------------------------------

export type Point = [number, number];            // [x, z]

// How the flat map is laid onto the Earth
export interface Origin {
    lat: number;
    lon: number;
}

// A height map: rows of heights, `spacing` metres apart, starting at
// (minX, minZ). Stored as whole numbers: height = offset + value * scale.
export interface HeightGrid {
    minX: number;
    minZ: number;
    spacing: number;
    columns: number;
    rows: number;
    offset: number;
    scale: number;
    file: string;           // the .bin file with the Uint16 values
    source?: string;        // 'swissalti3d': swisstopo's survey heights (tools/resort/survey.ts), not the satellites'
}

export type PisteDifficulty = 'novice' | 'easy' | 'intermediate' | 'advanced' | 'expert' | 'freeride' | 'park' | 'sled' | 'unknown';

export interface Piste {
    id: number;                 // OpenStreetMap id
    name: string;               // '' if it has none
    ref: string;                // the number on the piste map ('' if none)
    difficulty: PisteDifficulty;
    area: boolean;              // true: `points` is an outline, not a line
    groomed: boolean;           // false for ski routes / freeride
    points: Point[];
}

export type LiftType =
    'cable_car' | 'gondola' | 'mixed_lift' | 'chair_lift' | 'drag_lift' | 't-bar' |
    'j-bar' | 'platter' | 'rope_tow' | 'magic_carpet' | 'zip_line' | 'funicular' | 'railway' | 'goods' | 'other';

export interface Lift {
    id: number;
    name: string;
    ref: string;
    type: LiftType;
    occupancy: number;          // seats per chair / people per cabin (0 = unknown)
    bubble?: boolean;           // chairs with a plastic weather cover (missing = not mapped)
    // From the bottom to the top station. Points in between are towers
    // ("pylons") where the map has them.
    points: Point[];
    towers: boolean[];          // per point: is there a tower here?
    underground: boolean;       // e.g. a tunnel funicular
}

export interface Station {
    name: string;
    outline: Point[];           // building footprint ([] if only a point)
    point: Point;
}

export interface Peak {
    name: string;
    point: Point;
    height: number;             // metres, from the map (0 = unknown)
}

// A stop of a mountain railway or funicular (station or halt)
export interface RailStop {
    name: string;
    point: Point;
}

export interface Polygon {
    outer: Point[];
    holes: Point[][];
}

export interface Building {
    outline: Point[];
    levels: number;             // storeys (0 = unknown)
    kind: string;               // 'house', 'hotel', 'church'...
}

export interface ResortData {
    name: string;
    origin: Origin;
    bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
    terrain: HeightGrid;        // detailed ground where you ski
    backdrop: HeightGrid;       // coarse, much wider: the distant peaks
    pistes: Piste[];
    lifts: Lift[];
    stations: Station[];
    peaks: Peak[];
    railStops?: RailStop[];     // the mountain railways' stops (older bakes don't have them)
    forests: Polygon[];
    glaciers: Polygon[];
    water: Polygon[];
    buildings: Building[];
    attribution: string;
}
