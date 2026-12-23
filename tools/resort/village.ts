// --------------------------------------------------
// VILLAGE BAKER
//
// Downloads the streets of the village and its shops, restaurants,
// bars and hotels (with their real names) and saves them for the game:
//
//   node tools/resort/village.ts zermatt
//
// It writes public/resorts/<slug>/village.json, next to resort.json
// (which it doesn't touch). The game still works without this file:
// the village then just has no streets or shop signs.
// Downloads are cached in tools/resort/.cache, like the main baker's.
// --------------------------------------------------

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESORTS } from './resorts.ts';
import { toLocal } from '../../src/resort/geo.ts';
import { OVERPASS_SERVERS, type BoundingBox } from '../../src/resort/osm.ts';
import type { Origin, Point } from '../../src/resort/types.ts';
import type { Place, PlaceKind, Square, Street, VillageData } from '../../src/resort/villageData.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const cacheDir = join(here, '.cache');
const USER_AGENT = 'alpine-ski-game-resort-baker/0.1';

// The villages (streets are only fetched here; places come from the
// whole resort, so mountain restaurants and huts are included too)
const VILLAGES: Record<string, BoundingBox> = {
    zermatt: { south: 45.995, west: 7.72, north: 46.04, east: 7.78 }
};

const slug = process.argv[2];
const resort = RESORTS[slug];
const villageBox = VILLAGES[slug];
if (!resort || !villageBox) {
    console.log(`Usage: node tools/resort/village.ts <resort>\nKnown villages: ${Object.keys(VILLAGES).join(', ')}`);
    process.exit(1);
}
mkdirSync(cacheDir, { recursive: true });
const outDir = join(root, 'public', 'resorts', slug);

// (the same origin as the main baker, so everything lines up)
const { south, west, north, east } = resort.box;
const origin: Origin = { lat: (south + north) / 2, lon: (west + east) / 2 };

const box = (b: BoundingBox) => `(${b.south},${b.west},${b.north},${b.east})`;
const query = `[out:json][timeout:120];
(
  way["highway"~"^(pedestrian|living_street|residential|unclassified|service|footway|steps|track|path|tertiary)$"]${box(villageBox)};
  node["shop"]${box(resort.box)};
  way["shop"]${box(resort.box)};
  node["amenity"~"^(restaurant|cafe|bar|pub|fast_food|ice_cream|nightclub|bank|pharmacy)$"]${box(resort.box)};
  way["amenity"~"^(restaurant|cafe|bar|pub|fast_food|ice_cream|nightclub|bank|pharmacy)$"]${box(resort.box)};
  node["tourism"~"^(hotel|guest_house|hostel|alpine_hut|chalet|apartment|museum)$"]${box(resort.box)};
  way["tourism"~"^(hotel|guest_house|hostel|alpine_hut|chalet|apartment|museum)$"]${box(resort.box)};
);
out tags geom;`;

interface Element {
    type: 'node' | 'way';
    id: number;
    lat?: number;
    lon?: number;
    geometry?: { lat: number; lon: number }[];
    tags?: Record<string, string>;
}

async function ask(): Promise<{ elements: Element[] }> {
    const file = join(cacheDir, `village-${slug}-${hash(query)}.json`);
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    for (let round = 0; round < 4; round++) for (const server of OVERPASS_SERVERS) {
        if (round > 0 && server === OVERPASS_SERVERS[0]) await new Promise(r => setTimeout(r, 15000 * round));
        try {
            console.log(`  asking ${server} ...`);
            const response = await fetch(server, {
                method: 'POST',
                headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
                body: 'data=' + encodeURIComponent(query),
                signal: AbortSignal.timeout(180000)
            });
            const text = await response.text();
            if (response.ok && text.trimStart().startsWith('{')) {
                writeFileSync(file, text);
                return JSON.parse(text);
            }
            console.log(`  ... failed (HTTP ${response.status})`);
        } catch (error) {
            console.log(`  ... failed (${(error as Error).message})`);
        }
    }
    throw new Error('every Overpass server failed: try again in a few minutes');
}

function hash(text: string): string {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
}

const round = (p: Point): Point => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];

// How wide each kind of street is (metres), unless the map says
const WIDTHS: Record<string, number> = {
    tertiary: 7, residential: 5.5, unclassified: 5, living_street: 5, pedestrian: 6,
    service: 3.5, track: 3, footway: 2.2, path: 1.6, steps: 2
};

function placeKind(tags: Record<string, string>): PlaceKind | null {
    const amenity = tags.amenity, tourism = tags.tourism;
    if (amenity === 'restaurant' || amenity === 'fast_food') return 'restaurant';
    if (amenity === 'cafe' || amenity === 'ice_cream') return 'cafe';
    if (amenity === 'bar' || amenity === 'pub' || amenity === 'nightclub') return 'bar';
    if (amenity === 'bank') return 'bank';
    if (amenity === 'pharmacy') return 'shop';
    if (tourism === 'alpine_hut') return 'hut';
    if (tourism === 'museum') return 'museum';
    if (tourism) return 'hotel';
    if (tags.shop === 'sports' || tags.shop === 'ski' || tags.shop === 'outdoor') return 'sports';
    if (tags.shop) return 'shop';
    return null;
}

console.log(`Village of ${resort.name}:`);
const json = await ask();
const streets: Street[] = [];
const places: Place[] = [];
const squares: Square[] = [];
for (const element of json.elements) {
    const tags = element.tags ?? {};
    const points = element.type === 'node'
        ? [toLocal(origin, element.lon!, element.lat!)]
        : (element.geometry ?? []).map(g => toLocal(origin, g.lon, g.lat));
    if (!points.length) continue;

    const kind = placeKind(tags);
    if (kind) {
        if (!tags.name) continue;
        let x = 0, z = 0;
        const ring = points.length > 1 ? points.slice(0, -1) : points;
        for (const p of ring) { x += p[0]; z += p[1]; }
        places.push({ kind, name: tags.name, detail: tags.shop ?? tags.cuisine ?? '', point: round([x / ring.length, z / ring.length]) });
    } else if (tags.highway && element.type === 'way' && points.length > 1) {
        // a square: a pedestrian street drawn as an area
        if (tags.area === 'yes' && tags.highway === 'pedestrian' && points.length > 3 && !tags.indoor) {
            squares.push({ name: tags.name ?? '', outline: points.slice(0, -1).map(round) });
            continue;
        }
        if (tags.area === 'yes' || tags.tunnel === 'yes' || tags.indoor === 'yes') continue;
        const width = parseFloat(tags.width ?? '') || WIDTHS[tags.highway] || 3;
        streets.push({ kind: tags.highway, name: tags.name ?? '', width: Math.min(12, width), points: points.map(round) });
    }
}

const data: VillageData = { streets, places, squares };
writeFileSync(join(outDir, 'village.json'), JSON.stringify(data));
const count = (k: PlaceKind) => places.filter(p => p.kind === k).length;
console.log(`streets ${streets.length} (named ${streets.filter(s => s.name).length}), places ${places.length}: ` +
    `shops ${count('shop')}, sports ${count('sports')}, restaurants ${count('restaurant')}, cafes ${count('cafe')}, ` +
    `bars ${count('bar')}, hotels ${count('hotel')}, huts ${count('hut')}; squares ${squares.length}`);
console.log(`-> public/resorts/${slug}/village.json`);
