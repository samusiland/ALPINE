import type { Point } from './types.ts';

// --------------------------------------------------
// THE VILLAGE'S STREETS AND PLACES
// Made by tools/resort/village.ts from OpenStreetMap and saved as
// public/resorts/<name>/village.json. Optional: without it the village
// has no streets or shop signs.
// --------------------------------------------------

export interface Street {
    kind: string;               // 'pedestrian', 'footway', 'steps'...
    name: string;               // '' if it has none
    width: number;              // metres
    points: Point[];
}

// A paved square (the station square, the church square...): its outline
export interface Square {
    name: string;               // '' if it has none
    outline: Point[];           // (not closed: the last point isn't the first again)
}

export type PlaceKind = 'shop' | 'sports' | 'restaurant' | 'cafe' | 'bar' | 'bank' | 'hotel' | 'hut' | 'museum';

export interface Place {
    kind: PlaceKind;
    name: string;
    detail: string;             // the kind of shop or food ('' if unknown)
    point: Point;
}

export interface VillageData {
    streets: Street[];
    places: Place[];
    squares?: Square[];         // (older village files have none)
}

export async function loadVillage(slug: string): Promise<VillageData> {
    try {
        const response = await fetch(`${import.meta.env.BASE_URL}resorts/${encodeURIComponent(slug)}/village.json`);
        if (response.ok) return await response.json() as VillageData;
    } catch {
        // (no village file: carry on without)
    }
    return { streets: [], places: [] };
}
