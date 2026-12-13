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
    faces: number | SummitFace[];
    rotation: number;
    slope: number;
    inner: number;
    outer: number;
    // (with faces given one by one:)
    steepTop?: number;          // the top this many metres (across) is steeper: the "horn"
    summitRidge?: { azimuth: number; metres: number };  // a short ridge on from the top
    lean?: { azimuth: number; metres: number };         // the top leans over this way
    ledges?: number;            // metres between rock bands that hold snow (0: none)
    // steps on the ridges: a bump this high, this far out along this azimuth
    shoulders?: { azimuth: number; distance: number; height: number; width: number }[];
}

// One rock face of a rebuilt summit: which way it faces (degrees from
// north, clockwise) and how steep it is (height lost per metre). The
// ridges form where two faces meet.
export interface SummitFace { azimuth: number; slope: number }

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
            // The four faces, each its own steepness: the north face the
            // steepest, the east face (seen from Zermatt) broad and less
            // steep. Where they meet are the ridges: Hörnli (ENE, the
            // one climbed from Zermatt), Furggen (SE), Lion (SW, from
            // Italy) and Zmutt (NW). The top 300 m are steeper still (the
            // "shoulder" on the Hörnli ridge, then the horn), the summit
            // is a short ridge from the Swiss to the Italian top, and the
            // horn leans a little to the east. Snow lies on bands of
            // ledges across the layered rock.
            {
                name: 'Matterhorn', faces: [
                    { azimuth: 355, slope: 1.5 },       // north face
                    { azimuth: 103, slope: 1.15 },      // east face
                    { azimuth: 188, slope: 1.25 },      // south face
                    { azimuth: 274, slope: 1.3 }        // west face
                ],
                rotation: 0, slope: 1.2, inner: 700, outer: 1500,
                steepTop: 200, summitRidge: { azimuth: 258, metres: 80 },
                lean: { azimuth: 130, metres: 85 }, ledges: 45,
                // the Hörnli shoulder (about 4250 m): a step in the ridge
                // before the horn rises steeply to the top
                shoulders: [{ azimuth: 60, distance: 330, height: 45, width: 95 }]
            }
        ]
    }
};
