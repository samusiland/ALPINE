import type { Building, Lift, LiftType, Origin, Peak, Piste, PisteDifficulty, Point, Polygon, RailStop, Station } from './types.ts';
import { toLocal } from './geo.ts';

// --------------------------------------------------
// OPENSTREETMAP
//
// OpenStreetMap is built from three things:
//   node     – a point (latitude/longitude), e.g. a peak or a lift tower
//   way      – a line through nodes, e.g. a piste or a lift; closed ways
//              are outlines (a forest, a building)
//   relation – a group of ways, e.g. a forest with clearings in it
// Every one has "tags" saying what it is: piste:type=downhill,
// aerialway=chair_lift, landuse=forest...
//
// The Overpass API answers questions like "every piste in this box".
// --------------------------------------------------

// Public Overpass servers (they are busy; if one fails, try the next)
export const OVERPASS_SERVERS = [
    'https://overpass-api.de/api/interpreter',
    'https://z.overpass-api.de/api/interpreter',
    'https://lz4.overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
];

export interface BoundingBox { south: number; west: number; north: number; east: number }

// Everything a ski resort needs, in one question
export function overpassQuery(box: BoundingBox): string {
    const b = `(${box.south},${box.west},${box.north},${box.east})`;
    return `[out:json][timeout:180];
(
  way["piste:type"="downhill"]${b};
  relation["piste:type"="downhill"]${b};
  way["aerialway"]${b};
  node["aerialway"="station"]${b};
  way["railway"="funicular"]${b};
  way["railway"]["rack"]${b};
  way["landuse"="forest"]${b};
  relation["landuse"="forest"]${b};
  way["natural"="wood"]${b};
  relation["natural"="wood"]${b};
  way["natural"="glacier"]${b};
  relation["natural"="glacier"]${b};
  way["natural"="water"]${b};
  relation["natural"="water"]${b};
  way["building"]${b};
  node["natural"="peak"]["name"]${b};
);
out body;
>;
out body qt;`;
}

// The stops of the railways (stations and halts), asked separately so
// adding them didn't change (and re-download) the big question above
export function railStopQuery(box: BoundingBox): string {
    const b = `(${box.south},${box.west},${box.north},${box.east})`;
    return `[out:json][timeout:60];
(
  node["railway"~"^(station|halt|stop)$"]["name"]${b};
  node["public_transport"~"^(station|stop_position|platform)$"]["train"="yes"]["name"]${b};
  node["public_transport"~"^(station|stop_position|platform)$"]["funicular"="yes"]["name"]${b};
);
out body;`;
}

export function parseRailStops(json: { elements: OsmElement[] }, origin: Origin): RailStop[] {
    const stops: RailStop[] = [];
    for (const element of json.elements) {
        if (element.type !== 'node' || element.lon === undefined || element.lat === undefined || !element.tags?.name) continue;
        const point = toLocal(origin, element.lon, element.lat);
        // (one stop is often mapped several times: station, platform, the
        // spot the train stops at; keep one per name and place)
        if (stops.some(s => s.name === element.tags!.name && Math.hypot(s.point[0] - point[0], s.point[1] - point[1]) < 200)) continue;
        stops.push({ name: element.tags.name, point });
    }
    return stops;
}

interface OsmElement {
    type: 'node' | 'way' | 'relation';
    id: number;
    lat?: number;
    lon?: number;
    nodes?: number[];
    members?: { type: string; ref: number; role: string }[];
    tags?: Record<string, string>;
}

export interface ParsedFeatures {
    pistes: Piste[];
    lifts: Lift[];
    stations: Station[];
    peaks: Peak[];
    forests: Polygon[];
    glaciers: Polygon[];
    water: Polygon[];
    buildings: Building[];
}

const LIFT_TYPES: Record<string, LiftType> = {
    cable_car: 'cable_car', gondola: 'gondola', mixed_lift: 'mixed_lift', chair_lift: 'chair_lift',
    drag_lift: 'drag_lift', 't-bar': 't-bar', 'j-bar': 'j-bar', platter: 'platter',
    rope_tow: 'rope_tow', magic_carpet: 'magic_carpet', zip_line: 'zip_line', goods: 'goods'
};

const DIFFICULTIES: PisteDifficulty[] = ['novice', 'easy', 'intermediate', 'advanced', 'expert', 'freeride'];

export function parseOverpass(json: { elements: OsmElement[] }, origin: Origin): ParsedFeatures {
    const nodes = new Map<number, OsmElement>();
    const ways = new Map<number, OsmElement>();
    const relations: OsmElement[] = [];
    for (const element of json.elements) {
        if (element.type === 'node') {
            // (the same node can come twice: keep the one with tags)
            if (!nodes.has(element.id) || element.tags) nodes.set(element.id, element);
        } else if (element.type === 'way') {
            if (!ways.has(element.id) || element.tags) ways.set(element.id, element);
        } else relations.push(element);
    }

    const point = (id: number): Point | null => {
        const node = nodes.get(id);
        return node && node.lon !== undefined && node.lat !== undefined ? toLocal(origin, node.lon, node.lat) : null;
    };
    const line = (way: OsmElement): Point[] =>
        (way.nodes ?? []).map(point).filter((p): p is Point => p !== null);
    const isClosed = (way: OsmElement) =>
        !!way.nodes && way.nodes.length > 3 && way.nodes[0] === way.nodes[way.nodes.length - 1];

    const result: ParsedFeatures = {
        pistes: [], lifts: [], stations: [], peaks: [], forests: [], glaciers: [], water: [], buildings: []
    };

    // Ways that are part of a relation are handled with the relation
    const inRelation = new Set<number>();

    // ---------- RELATIONS (outlines with holes, piste groups) ----------
    for (const relation of relations) {
        const tags = relation.tags ?? {};
        const isPiste = tags['piste:type'] === 'downhill';
        const polygonKind = areaKind(tags);
        if (!isPiste && !polygonKind) continue;

        const memberWays = (relation.members ?? []).filter(m => m.type === 'way');
        memberWays.forEach(m => inRelation.add(m.ref));

        if (isPiste && tags.type !== 'multipolygon') {
            // A route: the piste's name and colour, made of several ways
            for (const member of memberWays) {
                const way = ways.get(member.ref);
                if (!way) continue;
                const piste = makePiste(way, line(way), isClosed(way), tags);
                if (piste) result.pistes.push(piste);
            }
            continue;
        }

        // A multipolygon: join the member ways into closed rings
        const outers = joinRings(memberWays.filter(m => m.role !== 'inner').map(m => ways.get(m.ref)).filter(isWay), line);
        const inners = joinRings(memberWays.filter(m => m.role === 'inner').map(m => ways.get(m.ref)).filter(isWay), line);
        for (const outer of outers) {
            const holes = inners.filter(ring => insidePolygon(ring[0], outer));
            if (isPiste) {
                result.pistes.push(makeArea(relation.id, outer, tags));
            } else if (polygonKind) {
                result[polygonKind].push({ outer, holes });
            }
        }
    }

    // ---------- WAYS ----------
    for (const way of ways.values()) {
        const tags = way.tags;
        if (!tags) continue;
        const points = line(way);
        if (points.length < 2) continue;

        if (tags['piste:type'] === 'downhill' && !inRelation.has(way.id)) {
            const piste = makePiste(way, points, isClosed(way), tags);
            if (piste) result.pistes.push(piste);
        }

        const aerialway = tags.aerialway;
        if (aerialway === 'station') {
            if (isClosed(way)) result.stations.push({ name: tags.name ?? '', outline: points, point: centroid(points) });
        } else if (aerialway && aerialway !== 'pylon' && !isClosed(way)) {
            result.lifts.push(makeLift(way, points, LIFT_TYPES[aerialway] ?? 'other', tags, nodes));
        }
        if (tags.railway === 'funicular' || (tags.railway && tags.rack)) {
            result.lifts.push(makeLift(way, points, tags.railway === 'funicular' ? 'funicular' : 'railway', tags, nodes));
        }

        if (tags.building && isClosed(way)) {
            result.buildings.push({
                outline: points.slice(0, -1),
                levels: Number(tags['building:levels']) || 0,
                kind: tags.building
            });
        }

        const kind = areaKind(tags);
        if (kind && isClosed(way) && !inRelation.has(way.id)) {
            result[kind].push({ outer: points, holes: [] });
        }
    }

    // ---------- NODES ----------
    for (const node of nodes.values()) {
        const tags = node.tags;
        if (!tags || node.lon === undefined || node.lat === undefined) continue;
        const p = toLocal(origin, node.lon, node.lat);
        if (tags.natural === 'peak' && tags.name) {
            result.peaks.push({ name: tags.name, point: p, height: parseFloat(tags.ele ?? '') || 0 });
        }
        if (tags.aerialway === 'station') {
            result.stations.push({ name: tags.name ?? '', outline: [], point: p });
        }
    }

    mergeRailwaySections(result.lifts);
    return result;
}

function isWay(way: OsmElement | undefined): way is OsmElement {
    return way !== undefined;
}

function areaKind(tags: Record<string, string>): 'forests' | 'glaciers' | 'water' | null {
    if (tags.landuse === 'forest' || tags.natural === 'wood') return 'forests';
    if (tags.natural === 'glacier') return 'glaciers';
    if (tags.natural === 'water') return 'water';
    return null;
}

function difficultyOf(tags: Record<string, string>): PisteDifficulty {
    const value = tags['piste:difficulty'];
    return (DIFFICULTIES as string[]).includes(value) ? value as PisteDifficulty : 'unknown';
}

function makePiste(way: OsmElement, points: Point[], closed: boolean, tags: Record<string, string>): Piste | null {
    const own = way.tags ?? {};
    // (a way's own tags win over the route's)
    const all = { ...tags, ...own };
    if (all['piste:type'] !== 'downhill') return null;
    if (all.disused === 'yes' || all['piste:status'] === 'closed' || all['piste:abandoned'] === 'yes' ||
        /stillgelegt|disused|abandoned/i.test(all.name ?? '')) return null;
    const area = closed && (all.area === 'yes' || own.area === 'yes');
    return {
        id: way.id,
        name: all['piste:name'] ?? all.name ?? '',
        ref: all['piste:ref'] ?? all.ref ?? '',
        difficulty: difficultyOf(all),
        area,
        groomed: all['piste:grooming'] !== 'backcountry' && difficultyOf(all) !== 'freeride',
        points: area ? points.slice(0, -1) : points
    };
}

function makeArea(id: number, outline: Point[], tags: Record<string, string>): Piste {
    return {
        id, name: tags['piste:name'] ?? tags.name ?? '', ref: tags['piste:ref'] ?? tags.ref ?? '',
        difficulty: difficultyOf(tags), area: true,
        groomed: tags['piste:grooming'] !== 'backcountry' && difficultyOf(tags) !== 'freeride',
        points: outline.slice(0, -1)
    };
}

function makeLift(way: OsmElement, points: Point[], type: LiftType, tags: Record<string, string>,
    nodes: Map<number, OsmElement>): Lift {
    const ids = way.nodes ?? [];
    const towers = ids.map((id, i) => {
        if (i === 0 || i === ids.length - 1) return false;
        const nodeTags = nodes.get(id)?.tags;
        // Points in the middle of a lift line are its towers (unless the
        // map says they are something else, e.g. a middle station)
        return !nodeTags || nodeTags.aerialway === 'pylon' || nodeTags.power === 'tower';
    });
    const underground = tags.tunnel === 'yes' || Number(tags.layer) < 0 || tags.location === 'underground';
    return {
        id: way.id,
        name: tags.name ?? '',
        ref: tags.ref ?? '',
        type,
        occupancy: Number(tags['aerialway:occupancy']) || 0,
        // a plastic weather cover on the chairs (yes / no; unknown if not mapped)
        ...(tags['aerialway:bubble'] === 'yes' ? { bubble: true } : tags['aerialway:bubble'] === 'no' ? { bubble: false } : {}),
        points,
        towers: towers.slice(0, points.length),
        underground
    };
}

// Railways come in many short pieces: join pieces with the same name
function mergeRailwaySections(lifts: Lift[]) {
    for (let i = 0; i < lifts.length; i++) {
        const a = lifts[i];
        if (a.type !== 'railway' && a.type !== 'funicular') continue;
        for (let j = i + 1; j < lifts.length; j++) {
            const b = lifts[j];
            if (b.type !== a.type || b.name !== a.name) continue;
            const joined = joinLines(a.points, b.points);
            if (!joined) continue;
            a.points = joined;
            a.towers = joined.map(() => false);
            a.underground = a.underground && b.underground;
            lifts.splice(j, 1);
            j = i;      // start again: the joined line may now meet others
        }
    }
}

function same(a: Point, b: Point): boolean {
    return Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
}

function joinLines(a: Point[], b: Point[]): Point[] | null {
    if (same(a[a.length - 1], b[0])) return [...a, ...b.slice(1)];
    if (same(b[b.length - 1], a[0])) return [...b, ...a.slice(1)];
    if (same(a[a.length - 1], b[b.length - 1])) return [...a, ...b.slice(0, -1).reverse()];
    if (same(a[0], b[0])) return [...b.slice(1).reverse(), ...a];
    return null;
}

// Joins pieces of outline into closed rings
function joinRings(ways: OsmElement[], line: (way: OsmElement) => Point[]): Point[][] {
    const pieces = ways.map(line).filter(p => p.length > 1);
    const rings: Point[][] = [];
    while (pieces.length) {
        let ring = pieces.shift()!;
        let grew = true;
        while (!same(ring[0], ring[ring.length - 1]) && grew) {
            grew = false;
            for (let i = 0; i < pieces.length; i++) {
                const joined = joinLines(ring, pieces[i]);
                if (joined) { ring = joined; pieces.splice(i, 1); grew = true; break; }
            }
        }
        if (ring.length > 3) rings.push(ring);
    }
    return rings;
}

export function insidePolygon(p: Point, polygon: Point[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, zi] = polygon[i], [xj, zj] = polygon[j];
        if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
}

function centroid(points: Point[]): Point {
    let x = 0, z = 0;
    for (const p of points) { x += p[0]; z += p[1]; }
    return [x / points.length, z / points.length];
}
