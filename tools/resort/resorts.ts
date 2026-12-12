import type { BoundingBox } from '../../src/resort/osm.ts';

// --------------------------------------------------
// RESORTS THE BAKER KNOWS
//
// box          – the area you can ski in (south/west/north/east, degrees);
//                a little wider than the pistes so the mountains around
//                them are there too
// spacing      – metres between height points
// zoom         – 0: Copernicus 30 m satellite heights (best), or which
//                Terrarium tiles to read (13 ≈ 13 m per pixel in the Alps)
// backdropBox  – a much bigger area, drawn coarsely: the peaks you see
//                on the horizon
// --------------------------------------------------

// A summit the satellites couldn't measure properly (too steep), rebuilt
// as a pyramid: `faces` 4 = four faces with ridges between them (like the
// Matterhorn), `rotation` turns it (degrees; 0 = faces point N/E/S/W),
// `slope` = height lost per metre, blended into the real ground between
// `inner` and `outer` metres from the top.
export interface Summit {
    name: string;
    faces: number;
    rotation: number;
    slope: number;
    inner: number;
    outer: number;
}

export interface ResortRecipe {
    name: string;
    box: BoundingBox;
    spacing: number;
    zoom: number;
    backdropBox: BoundingBox;
    backdropSpacing: number;
    backdropZoom: number;
    summits?: Summit[];
}

export const RESORTS: Record<string, ResortRecipe> = {
    zermatt: {
        // Zermatt, Switzerland, with Breuil-Cervinia and Valtournenche
        // (Italy): the "Matterhorn ski paradise", linked over the
        // Theodul glacier
        name: 'Zermatt – Matterhorn',
        box: { south: 45.877, west: 7.595, north: 46.05, east: 7.85 },
        spacing: 10,
        zoom: 0,
        backdropBox: { south: 45.68, west: 7.3, north: 46.24, east: 8.12 },
        backdropSpacing: 60,
        backdropZoom: 11,
        summits: [
            // Faces: north (slightly NNW), east (towards Zermatt), south
            // (Italy) and west; ridges Hörnli NE, Zmutt NW, Lion SW, Furggen SE
            { name: 'Matterhorn', faces: 4, rotation: -12, slope: 1.3, inner: 650, outer: 1400 }
        ]
    }
};
