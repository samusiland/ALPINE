import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder } from '../meshBuilder';
import { player, placePlayer } from '../player';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen, openProperty } from '../menu';
import { career, formatChf } from '../career';
import { allProperties, homeProperty, ownsProperty, registerProperties, updateRent, type Property } from '../properties';
import { findTreeCollision } from '../world/obstacles';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { StreetIndex } from './villageStreets.ts';
import type { Place } from './villageData.ts';
import type { Point } from './types.ts';
import { HomeInterior, type HomeSite } from './homeInterior.ts';
import { HomeOutside } from './homeOutside.ts';
import { planArea } from './homePlans.ts';
import { PAD_HALF } from './roofHelipad.ts';
import { wallTopOf } from './resortVillage.ts';
import { onHomeChanged } from '../homeStyle';

// --------------------------------------------------
// PROPERTIES FOR SALE (in the resort)
// Eight real buildings of the resort are for sale, each picked for what
// it is: a small old house in the village for a studio flat, a little
// barn on stilts, a chalet, a chalet by a piste up the mountain, a flat
// on Bahnhofstrasse, a mountain restaurant, a big chalet with the view,
// and the village's biggest hotel's penthouse. A red FOR SALE sign stands
// at each one's door; once it's yours the sign says so.
// --------------------------------------------------

// (The penthouse used to be sold in the railway station's canopy; it's in
// the biggest hotel now, under its old number, so whoever bought it has it)
const KEPT_IDS: Record<string, string> = { 'PENTHOUSE': 'home-7-1985--6782' };

const REACH = 8;                    // metres from the door: you can look at it

interface Candidate {
    outline: Point[];
    cx: number; cz: number;
    area: number;                   // m² of footprint
    levels: number;
    altitude: number;
    fromMiddle: number;             // metres from the middle of the village
}

interface Kind {
    kind: string;
    names: string[];
    description: string;
    price: number;
    rentShare: number;              // rent each payment, as a share of the price
    level: number;
    fits: (c: Candidate, x: Extra) => boolean;
    score: (c: Candidate, x: Extra) => number;
}

interface Extra { street: string; streetDistance: number; pisteDistance: number; restaurant: Place | null; hotel: boolean }

const KINDS: Kind[] = [
    {
        kind: 'STUDIO FLAT', names: ['Studio Mischabel', 'Studio Edelweiss', 'Studio Alpenrose'],
        description: 'A small flat under the roof of an old village house: one room with a sleeping corner, a tiny kitchen and a balcony over the street. The church bells are your alarm clock.',
        price: 2500, rentShare: 0.015, level: 1,
        fits: (c, x) => c.fromMiddle < 700 && c.area > 70 && c.area < 170 && x.streetDistance < 12,
        score: c => -c.fromMiddle
    },
    {
        kind: 'RESTORED STADEL', names: ['Stadel Lärchenholz', 'Stadel zum See', 'Der alte Stadel'],
        description: 'An old larch-wood barn on stone stilts (the flat "mouse stones" kept the mice out of the grain), turned into a tiny holiday home with a wood stove.',
        price: 6500, rentShare: 0.015, level: 1,
        fits: c => c.area > 22 && c.area < 60 && c.altitude > 1580 && c.altitude < 2100 && c.fromMiddle > 300 && c.fromMiddle < 2500,
        score: c => -Math.abs(c.fromMiddle - 900)
    },
    {
        kind: 'VILLAGE CHALET', names: ['Chalet Arvenholz', 'Chalet Steinbock', 'Chalet Bergkristall'],
        description: 'A proper Zermatt chalet: a stone ground floor, dark larch wood above, three bedrooms, a sauna in the cellar and a table on the balcony for the evening sun.',
        price: 15000, rentShare: 0.015, level: 2,
        fits: (c, x) => c.fromMiddle < 1100 && c.area > 130 && c.area < 240 && x.streetDistance < 18,
        score: c => -Math.abs(c.fromMiddle - 450)
    },
    {
        kind: 'SKI-IN SKI-OUT CHALET', names: ['Chalet Pistenblick', 'Chalet Schneehase', 'Chalet Gemse'],
        description: 'A chalet right by the piste up on the mountain: step out of the door, click into your skis and go. In the evening the last skiers pass the window.',
        price: 32000, rentShare: 0.015, level: 3,
        fits: (c, x) => c.altitude > 1900 && c.altitude < 2600 && c.area > 60 && c.area < 220 && x.pisteDistance < 40,
        score: (c, x) => -x.pisteDistance - Math.abs(c.altitude - 2150) * 0.05
    },
    {
        kind: 'APARTMENT ON BAHNHOFSTRASSE', names: ['Apartment Bahnhofstrasse'],
        description: 'A big apartment on the main street, above the shops: the horse carriages and electric taxis below, the Matterhorn at the end of the street.',
        price: 48000, rentShare: 0.016, level: 4,
        fits: (c, x) => x.street === 'Bahnhofstrasse' && x.streetDistance < 25 && c.area > 180,
        score: c => c.area
    },
    {
        kind: 'MOUNTAIN RESTAURANT', names: ['Restaurant'],
        description: 'A restaurant on the mountain, with a sun terrace by the piste. It pays: skiers stop for rösti, a coffee and the view.',
        price: 85000, rentShare: 0.025, level: 5,
        fits: (c, x) => !!x.restaurant && c.altitude > 1900 && c.altitude < 3000 && x.pisteDistance < 40,
        score: (c, x) => -x.pisteDistance + c.altitude * 0.01
    },
    {
        kind: 'CHALET WITH MATTERHORN VIEW', names: ['Chalet Hörnliblick', 'Chalet Matterhornblick'],
        description: 'A large chalet high above the village, all glass on the south side: the Matterhorn fills the living room. Open fire, hot tub, room for the whole team.',
        price: 130000, rentShare: 0.016, level: 6,
        fits: c => c.altitude > 1650 && c.altitude < 1950 && c.fromMiddle < 1600 && c.area > 170 && c.area < 450,
        score: c => c.altitude
    },
    {
        kind: 'PENTHOUSE', names: ['Penthouse'],
        description: 'The top floor of the biggest hotel in the village: a private lift, a roof terrace, five bedrooms, a view down the whole valley and a helipad on the roof. Only a legend lives here.',
        price: 250000, rentShare: 0.016, level: 8,
        fits: (c, x) => x.hotel && c.fromMiddle < 900 && c.area > 500,
        score: c => c.area
    }
];

interface Spot { property: Property; sign: pc.MeshInstance; site: HomeSite }

export class ResortProperties {
    private readonly spots: Spot[] = [];
    private readonly forSale = new Map<string, pc.StandardMaterial>();
    private readonly sold: pc.StandardMaterial;
    private readonly hint: HTMLDivElement;
    private enter = false;
    private shown = '';
    readonly interior: HomeInterior;
    readonly outside: HomeOutside;

    constructor(ground: ResortGround, macro: MacroMaps, streets: StreetIndex, places: Place[], middle: Point) {
        // every building, with what we need to choose
        const candidates: Candidate[] = ground.resort.buildings.map(b => {
            const [cx, cz] = centroid(b.outline);
            return {
                outline: b.outline, cx, cz, area: Math.abs(signedArea(b.outline)), levels: b.levels,
                altitude: ground.baseHeight(cx, cz), fromMiddle: Math.hypot(cx - middle[0], cz - middle[1])
            };
        }).filter(c => c.outline.length >= 3);
        const restaurants = places.filter(p => p.kind === 'restaurant' || p.kind === 'hut');
        const cache = new Map<Candidate, Extra>();
        const extra = (c: Candidate): Extra => {
            const known = cache.get(c);
            if (known) return known;
            const hit = streets.nearest(c.cx, c.cz, 30);
            let pisteDistance = Infinity;
            for (let r = 0; r <= 40 && pisteDistance === Infinity; r += 8) {
                for (let a = 0; a < 6.28; a += 0.5) {
                    const h = ground.pisteHit(c.cx + Math.cos(a) * r, c.cz + Math.sin(a) * r);
                    if (h && h.coverage > 0.5) { pisteDistance = r; break; }
                }
            }
            const restaurant = restaurants.find(p => Math.hypot(p.point[0] - c.cx, p.point[1] - c.cz) < Math.sqrt(c.area) * 0.7 + 6) ?? null;
            const hotel = c.area > 500 && places.some(p => p.kind === 'hotel' && within(c.outline, p.point[0], p.point[1]));
            const found = { street: hit?.street.name ?? '', streetDistance: hit?.distance ?? Infinity, pisteDistance, restaurant, hotel };
            cache.set(c, found);
            return found;
        };
        // (only buildings that are really there: some are left out at lift
        // stations, and a station's canopy has a roof but no walls)
        const standing = (c: Candidate) => wallTopOf(c.outline) !== undefined && findTreeCollision(c.cx, c.cz, Math.min(8, Math.sqrt(c.area) / 2))?.name === 'house';

        const taken: Point[] = [];
        const properties: Property[] = [];
        KINDS.forEach((kind, k) => {
            let best: { c: Candidate; x: Extra; score: number } | null = null;
            for (const c of candidates) {
                if (taken.some(([x, z]) => Math.hypot(x - c.cx, z - c.cz) < 120)) continue;
                // (cheap checks first)
                if (kind.kind !== 'MOUNTAIN RESTAURANT' && kind.kind !== 'APARTMENT ON BAHNHOFSTRASSE' && !kind.fits(c, { street: '', streetDistance: 0, pisteDistance: 0, restaurant: null, hotel: true })) continue;
                const x = extra(c);
                if (!kind.fits(c, x) || !standing(c)) continue;
                const score = kind.score(c, x);
                if (!best || score > best.score) best = { c, x, score };
            }
            if (!best) return;
            const door = doorOf(best.c, ground, streets);
            if (!door) return;
            taken.push([best.c.cx, best.c.cz]);
            const { c, x } = best;
            const name = kind.kind === 'MOUNTAIN RESTAURANT' && x.restaurant ? `Restaurant ${x.restaurant.name.replace(/^Restaurant\s+/i, '')}`
                : kind.names[Math.floor(Math.abs(c.cx * 7 + c.cz * 13)) % kind.names.length];
            const where = c.fromMiddle < 1000 && x.street ? `${x.street}, Zermatt` : c.fromMiddle < 1000 ? 'Zermatt village'
                : c.altitude < 2000 ? `Above Zermatt, ${Math.round(c.altitude)} m` : `On the mountain, ${Math.round(c.altitude)} m`;
            properties.push({
                id: KEPT_IDS[kind.kind] ?? `home-${k}-${Math.round(c.cx)}-${Math.round(c.cz)}`,
                kind: kind.kind, name, where, description: kind.description,
                price: kind.price, rent: Math.round(kind.price * kind.rentShare / 5) * 5, level: kind.level,
                area: planArea(kind.kind), altitude: c.altitude,
                x: door.standX, z: door.standZ, heading: Math.atan2(-door.nx, -door.nz) * 180 / Math.PI
            });
            this.spots.push({
                property: properties[properties.length - 1], sign: this.buildSign(ground, macro, door, kind.price),
                site: {
                    property: properties[properties.length - 1], outline: c.outline, levels: c.levels,
                    wallX: door.standX - door.nx * 5, wallZ: door.standZ - door.nz * 5, nx: door.nx, nz: door.nz
                }
            });
        });

        this.interior = new HomeInterior((x, z) => ground.surfaceHeight(x, z), ground.resort.peaks?.find(p => p.name === 'Matterhorn')?.point ?? null);
        this.sold = signMaterial(macro, 'sold', 0);
        for (const spot of this.spots) this.forSale.set(spot.property.id, spot.sign.material as pc.StandardMaterial);
        this.refreshSigns();

        // start at your home (if you have one)
        ground.home = () => {
            const home = homeProperty();
            // (in the village you come out of the door on foot, skis on
            // your shoulder; up on the mountain, ready to ski)
            return home ? { x: home.x, z: home.z, heading: home.heading, onFoot: inVillage(home) } : null;
        };

        // what you've bought for outside your homes (homeOutside.ts)
        this.outside = new HomeOutside(ground, macro, streets, this.spots.map(sp => sp.site), site => {
            const at = this.interior.padOf(site);
            return at && {
                x: at.x, z: at.z, y: at.y,
                roof: { heading: at.heading, half: PAD_HALF, onIt: () => this.interior.onPad, stepOut: (x, z, heading, first) => this.interior.enterFromPad(site, x, z, heading, first) }
            };
        });
        this.outside.refresh();
        onHomeChanged(id => this.outside.refresh(id));
        registerProperties(properties, p => this.goTo(p), () => { this.refreshSigns(); this.outside.refresh(); });

        this.hint = document.createElement('div');
        this.hint.className = 'race-hint property-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.repeat && !isMenuOpen()) this.enter = true;
        });
        console.log(`ALPINE: ${properties.length} properties for sale: ${properties.map(p => `${p.kind} (${p.name}, ${p.where})`).join('; ')}`);
    }

    // Fast travel: to the door, facing the house
    goTo(p: Property) {
        placePlayer(p.x, p.z, p.heading, inVillage(p));
        resetSkiTracks();
        snapCamera();
    }

    // The signs: FOR SALE (with the price), or YOURS
    private refreshSigns() {
        for (const spot of this.spots) {
            spot.sign.material = ownsProperty(spot.property.id) ? this.sold : this.forSale.get(spot.property.id)!;
        }
    }

    // At the door of a home of yours (or inside): ENTER is for going in
    // (not for the restaurant's menu, when it's your restaurant)
    atOwnDoor(): boolean {
        if (this.interior.inside || player.indoors) return true;
        return allProperties().some(p => ownsProperty(p.id) && Math.hypot(p.x - player.x, p.z - player.z) < REACH);
    }

    update(dt: number, busy: boolean) {
        updateRent(dt);
        this.interior.update(dt);
        const enter = this.enter;
        this.enter = false;
        let near: Property | null = null;
        if (!busy && !this.interior.inside && !player.indoors && !player.riding && !player.airborne && !player.gliding && player.speed < 3) {
            let best = REACH;
            for (const p of allProperties()) {
                const d = Math.hypot(p.x - player.x, p.z - player.z);
                if (d < best) { best = d; near = p; }
            }
        }
        const text = near
            ? ownsProperty(near.id)
                ? `${near.name.toUpperCase()} · YOURS${career.home === near.id ? ' · HOME' : ''}\nPRESS ENTER TO GO IN`
                : `${near.kind} · FOR SALE · ${formatChf(near.price)}\nPRESS ENTER TO VIEW IT`
            : '';
        if (text !== this.shown) {
            this.shown = text;
            this.hint.textContent = text;
            this.hint.style.display = text ? 'block' : 'none';
        }
        if (near && enter) {
            this.shown = '';
            this.hint.style.display = 'none';
            // your own: walk in; one for sale: the agent's page
            const spot = this.spots.find(s => s.property.id === near!.id);
            if (ownsProperty(near.id) && spot) this.interior.enter(spot.site);
            else openProperty(near.id);
        }
    }

    // A sign on a post by the door, facing out
    private buildSign(ground: ResortGround, macro: MacroMaps, door: Door, price: number): pc.MeshInstance {
        const m = new MeshBuilder();
        const y = ground.surfaceHeight(door.signX, door.signZ);
        const rx = -door.nz, rz = door.nx;          // along the board
        const POST: [number, number, number] = [70, 56, 44];
        for (const side of [-1, 1]) {
            const px = door.signX + rx * 0.5 * side, pz = door.signZ + rz * 0.5 * side;
            m.addBeam([px, y - 0.3, pz], [px, y + 1.75, pz], 0.035, POST, 6);
        }
        // the board, both faces (the picture reads right from either side)
        for (const face of [1, -1]) {
            const nx = door.nx * face, nz = door.nz * face;
            m.addSurface(1, 1, (r, c) => {
                const t = face > 0 ? 1 - c : c;
                const along = (t - 0.5) * 1.2;
                return [door.signX + rx * along + nx * 0.03, y + (r ? 0.95 : 1.7), door.signZ + rz * along + nz * 0.03];
            }, { uv: (r, c) => [c, r], color: () => [255, 255, 255], facing: [nx, 0, nz] });
        }
        const instance = new pc.MeshInstance(m.toMesh(app.graphicsDevice), signMaterial(macro, 'sale', price));
        const e = new pc.Entity('Property sign');
        e.addComponent('render', { meshInstances: [instance], castShadows: true, receiveShadows: true });
        app.root.addChild(e);
        return instance;
    }
}

// ---------- WHERE THE DOOR IS ----------

interface Door { signX: number; signZ: number; standX: number; standZ: number; nx: number; nz: number }

// The middle of the wall that faces a street (or open snow), and a spot
// in front of it that isn't inside another building
function doorOf(c: Candidate, ground: ResortGround, streets: StreetIndex): Door | null {
    let best: Door | null = null, bestScore = Infinity;
    const free = (x: number, z: number) => findTreeCollision(x, z, 0.5)?.name !== 'house';
    for (let i = 0; i < c.outline.length; i++) {
        const [ax, az] = c.outline[i], [bx, bz] = c.outline[(i + 1) % c.outline.length];
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 2.5) continue;
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        let nx = -(bz - az) / length, nz = (bx - ax) / length;
        if (within(c.outline, mx + nx * 0.3, mz + nz * 0.3)) { nx = -nx; nz = -nz; }      // (outwards)
        const standX = mx + nx * 5, standZ = mz + nz * 5;
        if (!free(standX, standZ) || !free(mx + nx * 2.2, mz + nz * 2.2)) continue;
        const street = streets.nearest(standX, standZ, 40)?.distance ?? 40;
        const slope = Math.abs(ground.baseHeight(standX, standZ) - ground.baseHeight(mx, mz));
        const score = street + slope * 3 - Math.min(length, 10) * 0.3;
        if (score < bestScore) {
            bestScore = score;
            best = { signX: mx + nx * 2.2, signZ: mz + nz * 2.2, standX, standZ, nx, nz };
        }
    }
    return best;
}

function within(outline: Point[], x: number, z: number): boolean {
    let inner = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
        const [xi, zi] = outline[i], [xj, zj] = outline[j];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inner = !inner;
    }
    return inner;
}

function signedArea(points: Point[]): number {
    let area = 0;
    for (let i = 0; i < points.length; i++) {
        const [ax, az] = points[i], [bx, bz] = points[(i + 1) % points.length];
        area += ax * bz - bx * az;
    }
    return area / 2;
}

function centroid(points: Point[]): Point {
    let x = 0, z = 0;
    for (const [px, pz] of points) { x += px; z += pz; }
    return [x / points.length, z / points.length];
}

// The board's picture: an estate agent's red FOR SALE sign (in German
// and English, as in Zermatt), or a wooden name board once it's yours
function signMaterial(macro: MacroMaps, kind: 'sale' | 'sold', price: number): pc.StandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 320;
    const ctx = canvas.getContext('2d')!;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (kind === 'sale') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 512, 320);
        ctx.fillStyle = '#c8161d';
        ctx.fillRect(0, 0, 512, 118);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 58px Arial, Helvetica, sans-serif';
        ctx.fillText('ZU VERKAUFEN', 256, 62);
        ctx.fillStyle = '#c8161d';
        ctx.font = 'bold 50px Arial, Helvetica, sans-serif';
        ctx.fillText('FOR SALE', 256, 168);
        ctx.fillStyle = '#222';
        ctx.font = 'bold 46px Arial, Helvetica, sans-serif';
        ctx.fillText(formatChf(price), 256, 250);
        ctx.strokeStyle = '#c8161d';
        ctx.lineWidth = 10;
        ctx.strokeRect(5, 5, 502, 310);
    } else {
        // a carved wooden board
        const g = ctx.createLinearGradient(0, 0, 0, 320);
        g.addColorStop(0, '#7a4f2c');
        g.addColorStop(1, '#5a3820');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 512, 320);
        for (let k = 0; k < 40; k++) {
            ctx.strokeStyle = `rgba(40, 24, 12, ${0.15 + Math.random() * 0.2})`;
            ctx.lineWidth = 1 + Math.random() * 2;
            ctx.beginPath();
            const y = Math.random() * 320;
            ctx.moveTo(0, y);
            ctx.bezierCurveTo(170, y + Math.random() * 12 - 6, 340, y + Math.random() * 12 - 6, 512, y + Math.random() * 10 - 5);
            ctx.stroke();
        }
        ctx.fillStyle = '#f3e3c3';
        ctx.font = 'bold 64px Georgia, serif';
        ctx.fillText('PRIVAT', 256, 120);
        ctx.font = 'bold 40px Georgia, serif';
        ctx.fillText('· YOURS ·', 256, 212);
    }
    const texture = new pc.Texture(app.graphicsDevice, { width: 512, height: 320, mipmaps: true, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE });
    texture.setSource(canvas);
    const m = new pc.StandardMaterial();
    m.diffuseMap = texture;
    m.diffuseVertexColor = true;
    m.useMetalness = true;
    m.metalness = 0;
    m.gloss = 0.3;
    applyMountainLight(m, macro);
    m.update();
    return m;
}

// A house down in the village (not one up on the pistes)
function inVillage(p: Property): boolean {
    return p.altitude < 1750;
}
