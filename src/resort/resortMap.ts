import { borderLine } from './border.ts';
import { player, placePlayer } from '../player';
import { clearKeys } from '../input';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen } from '../menu';
import { shareMapKeys, claimMapKey } from '../pisteMap';
import type { Difficulty } from '../world/maps';
import type { ResortGround, PisteShape } from './resortGround.ts';
import type { Lift, Point, Polygon } from './types.ts';
import type { Place, PlaceKind, Street } from './villageData.ts';
import type { Race, ResortRaces } from './resortRaces.ts';
import { formatChf, formatTime, placeName, career } from '../career';
import { allProperties, ownsProperty, type Property } from '../properties';
import type { ResortProperties } from './resortProperties.ts';
import type { MapPin } from './mapPin.ts';


// A taxi as the map shows it
export interface MapTaxi { x: number; z: number; heading: number; yours: boolean }
// --------------------------------------------------
// THE RESORT'S PISTE MAP (M)
//
// A map seen from straight above, like the resort's own piste map:
//   - the mountains, painted once from the real heights: snow lit from
//     the north-west (the map-makers' tradition), bare rock on the steep
//     faces, forests, lakes, glaciers, the village and 100 m contour lines
//   - every piste in its colour with its number, every lift, the peaks
//   - you, as an arrow pointing where you ski
// Drag to move it, scroll to zoom, click a piste to ski it from there
// or a lift to go to its top station. Right-click anywhere (or click open
// ground) to pin a spot: then the game shows you the way (mapPin.ts). Zoomed in on the village it turns
// into a town plan: every street and house drawn sharp, the streets'
// names along them and, closer still, the shops, restaurants and hotels.
// --------------------------------------------------

export const COLORS: Record<Difficulty, string> = { green: '#2aa84a', blue: '#2f6fe8', red: '#e0352a', black: '#151515', park: '#f28a1e', route: '#f2b21e', sled: '#8a3fb0' };
const LEVEL_NAMES: Partial<Record<Difficulty, string>> = { green: 'BEGINNER', blue: 'EASY', red: 'INTERMEDIATE', black: 'DIFFICULT', route: 'SKI ROUTE (UNGROOMED)', park: 'SNOWPARK', sled: 'SLED RUN' };
const LIFT_NAMES: Record<string, string> = {
    cable_car: 'Cable car', gondola: 'Gondola', mixed_lift: 'Gondola & chairs', chair_lift: 'Chairlift',
    drag_lift: 'Drag lift', t_bar: 'T-bar', j_bar: 'Drag lift', platter: 'Platter lift', rope_tow: 'Rope tow',
    magic_carpet: 'Magic carpet', railway: 'Railway', funicular: 'Funicular'
};

const PIN_COLOUR = '#e82c68';

const MIN_SCALE = 0.04;     // screen pixels per metre: whole resort
const MAX_SCALE = 8;        // close up (a street plan)
const TOWN_PLAN = 0.6;      // pixels per metre: from here the streets and houses are drawn sharp
const STREET_NAMES = 1.1;   // ... and their names
const PLACE_NAMES = 2.4;    // ... and the shops, restaurants and hotels
const SLOPE_PIXEL = 8;       // metres per pixel in the picture of a wide slope of more than one colour
const HIT_PIXELS = 10;      // how close the mouse must be to a piste or lift

type Hover =
    | { kind: 'piste'; shape: PisteShape; x: number; z: number; dirX: number; dirZ: number }
    | { kind: 'lift'; lift: Lift; x: number; z: number }
    | { kind: 'race'; race: Race; x: number; z: number }
    | { kind: 'jump'; x: number; z: number }
    | { kind: 'pin'; x: number; z: number }
    | { kind: 'property'; property: Property; x: number; z: number }
    | { kind: 'challenge'; challenge: MapChallenge; x: number; z: number };

// A speed trap or jump zone (resort/challenges.ts): where, which way you
// ski through it, your stars and what they need
export interface MapChallenge {
    kind: 'speed' | 'jump';
    name: string;
    x: number; z: number;
    dx: number; dz: number;
    park: boolean;              // a kicker in the snowpark (drawn smaller)
    stars: number;              // earned 0..3
    need: number[];             // km/h or metres for each star
    best: number;               // 0 if never done
    daily?: boolean;            // today's daily challenge (dailyChallenges.ts)
}

// (the park's kickers get their own markers only zoomed in this far: pixels per metre)
const PARK_MARKERS = 0.35;

export class ResortMap {
    private readonly ground: ResortGround;
    private readonly overlay: HTMLDivElement;
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D;
    private readonly background: HTMLCanvasElement;
    private readonly lifts: Lift[];
    private open = false;
    private time = 0;
    private names = true;          // lift names (not on the mini map)

    // The view: the world point at the middle of the screen and the zoom
    private centerX = 0;
    private centerZ = 0;
    private scale = 0.25;

    private hover: Hover | null = null;
    private streets: Street[] = [];
    private places: Place[] = [];
    private races: ResortRaces | null = null;
    private properties: ResortProperties | null = null;
    private taxis: () => MapTaxi[] = () => [];
    private jobTarget: () => { x: number; z: number } | null = () => null;
    private guidePoint: () => { x: number; z: number } | null = () => null;
    private jump: { point: { x: number; z: number }; label: () => string; goToStart: () => void } | null = null;
    private dragging = false;
    private dragMoved = 0;
    private lastPointer = [0, 0];

    constructor(ground: ResortGround, forestDensity: Float32Array) {
        this.ground = ground;
        this.lifts = ground.resort.lifts.filter(l => l.points.length > 1 && l.type !== 'goods');
        this.background = this.paintBackground(forestDensity);

        this.overlay = document.createElement('div');
        this.overlay.className = 'piste-map resort-map';
        this.overlay.innerHTML = `
            <canvas></canvas>
            <div class="piste-map-panel">
                <div class="piste-map-title">${ground.resort.name.toUpperCase()}</div>
                <div class="piste-map-subtitle">PISTE MAP</div>
                <div class="piste-map-legend">
                    ${this.legendRows()}
                    <div><span class="legend-lift legend-lift-dark"></span>LIFT</div>
                    <div><span class="legend-race"></span>RACE START</div>
                    <div><span class="legend-trap"></span>SPEED TRAP</div>
                    <div><span class="legend-jumpzone"></span>JUMP ZONE</div>
                    <div><span class="legend-property"></span>PROPERTY</div>
                    <div><span class="legend-taxi"></span>TAXI</div>
                    <div><span class="legend-job"></span>YOUR JOB (J) · HELICOPTER (H)</div>
                    <div><span class="legend-guide"></span>MATTERHORN GUIDE</div>
                    <div><span class="legend-pin"></span>YOUR PIN</div>
                    <div><span class="legend-you"></span>YOU ARE HERE</div>
                </div>
                <div class="piste-map-close">DRAG TO MOVE · SCROLL TO ZOOM<br>ZOOM IN FOR STREET NAMES<br>CLICK A PISTE TO SKI IT<br>CLICK A LIFT TO GO TO THE TOP<br>CLICK A FLAG TO GO TO A RACE<br>CLICK A TRAP OR JUMP TO TRY IT<br>CLICK A HOUSE TO GO TO IT<br><b>RIGHT-CLICK TO PIN ANY SPOT</b><br><b>RIGHT-CLICK YOUR PIN TO REMOVE IT</b><br>M &nbsp;OR&nbsp; ESC &nbsp;TO CLOSE</div>
            </div>
            <div class="resort-map-way"></div>
            <div class="resort-map-tag"></div>
        `;
        document.querySelector('#hud')!.appendChild(this.overlay);
        this.canvas = this.overlay.querySelector('canvas')!;
        this.ctx = this.canvas.getContext('2d')!;

        this.listen();
        shareMapKeys(() => this.open);
    }

    // The village's streets and places (for the town plan when zoomed in)
    setVillage(streets: Street[], places: Place[]) {
        this.streets = streets;
        this.places = places.filter(p => p.name);
    }

    // The race starts (a flag each; click one to go to its start)
    setRaces(races: ResortRaces) {
        this.races = races;
    }

    // The properties for sale (a house symbol each; yours: click to go there)
    setProperties(properties: ResortProperties) {
        this.properties = properties;
    }

    // The taxis driving round the village (where they are right now)
    setTaxis(taxis: () => MapTaxi[]) {
        this.taxis = taxis;
    }

    // Where your job says to go (a pin)
    setJob(target: () => { x: number; z: number } | null) {
        this.jobTarget = target;
    }

    // The ski jump's event hill (resort/skiJump.ts)
    setJump(jump: { point: { x: number; z: number }; label: () => string; goToStart: () => void }) {
        this.jump = jump;
    }

    // The speed traps and jump zones
    private challenges: () => MapChallenge[] = () => [];
    setChallenges(list: () => MapChallenge[]) {
        this.challenges = list;
    }

    // Where the Matterhorn guide waits (Schwarzsee)
    setGuide(point: () => { x: number; z: number } | null) {
        this.guidePoint = point;
    }

    // Your pin: set on this map, shown in the world
    private pin: MapPin | null = null;
    setPin(pin: MapPin) {
        this.pin = pin;
    }

    private dropPin(sx: number, sy: number) {
        const [x, z] = this.toWorld(sx, sy);
        const g = this.ground.resort.terrain;
        if (x < g.minX + 50 || z < g.minZ + 50 || x > g.minX + (g.columns - 1) * g.spacing - 50 || z > g.minZ + (g.rows - 1) * g.spacing - 50) return;
        this.pin?.set({ x, z, label: this.nameNear(x, z) });
        this.hover = null;
    }

    // What a spot is called: the peak, lake, piste or lift station right there
    private nameNear(x: number, z: number): string {
        let name = '', best = 220;
        for (const peak of this.ground.resort.peaks) {
            const d = Math.hypot(peak.point[0] - x, peak.point[1] - z);
            if (peak.name && d < best) { best = d; name = peak.name; }
        }
        best = Math.min(best, 110);
        for (const lift of this.lifts) {
            if (!lift.name) continue;
            for (const [px, pz] of [lift.points[0], lift.points[lift.points.length - 1]]) {
                const d = Math.hypot(px - x, pz - z);
                if (d < best) { best = d; name = `${lift.name} lift`; }
            }
        }
        best = Math.min(best, 60);
        for (const shape of this.ground.shapes) {
            if (shape.piste.area || !shape.info.name) continue;
            const near = nearestOnLine(shape.points, x, z);
            if (near && near.distance < best) { best = near.distance; name = shape.info.name; }
        }
        return name;
    }

    isOpen(): boolean {
        return this.open;
    }

    // ---------- OPENING AND CLOSING ----------

    // Open it (the mini map's click), unless the pause menu is up
    openMap() {
        if (!this.open && !isMenuOpen()) this.setOpen(true);
    }

    private setOpen(value: boolean) {
        this.open = value;
        this.overlay.classList.toggle('open', value);
        document.body.classList.toggle('piste-map-open', value);
        clearKeys();        // forget held keys, so the skier doesn't carry on turning
        if (value) {
            // start on you, showing a few kilometres around
            this.centerX = player.x;
            this.centerZ = player.z;
            this.scale = 0.22;
            this.hover = null;
        }
    }

    private listen() {
        window.addEventListener('keydown', event => {
            const key = event.key.toLowerCase();
            if (key === 'escape' && this.open) {
                claimMapKey(event);
                this.setOpen(false);
            } else if (key === 'm' && !event.repeat && (this.open || !isMenuOpen())) {
                this.setOpen(!this.open);
            }
        });

        const canvas = this.canvas;
        // (right button, two fingers on a trackpad, or CTRL and click: a
        // pin; on your pin: it's taken away)
        canvas.addEventListener('contextmenu', event => {
            event.preventDefault();
            this.dragging = false;
            if (this.onPin(event.clientX, event.clientY, 18)) { this.pin?.set(null); this.hover = null; }
            else this.dropPin(event.clientX, event.clientY);
        });
        canvas.addEventListener('pointerdown', event => {
            if (event.button !== 0 || event.ctrlKey) return;
            this.dragging = true;
            this.dragMoved = 0;
            this.lastPointer = [event.clientX, event.clientY];
            canvas.setPointerCapture(event.pointerId);
        });
        canvas.addEventListener('pointermove', event => {
            if (this.dragging) {
                const dx = event.clientX - this.lastPointer[0], dy = event.clientY - this.lastPointer[1];
                this.dragMoved += Math.abs(dx) + Math.abs(dy);
                this.centerX -= dx / this.scale;
                this.centerZ -= dy / this.scale;
                this.lastPointer = [event.clientX, event.clientY];
            }
            this.hover = this.dragMoved > 4 ? null : this.findUnder(event.clientX, event.clientY);
            canvas.style.cursor = this.dragging && this.dragMoved > 4 ? 'grabbing' : this.hover ? 'pointer' : 'grab';
        });
        canvas.addEventListener('pointerup', event => {
            if (!this.dragging) return;
            this.dragging = false;
            if (this.dragMoved > 4) return;     // that was a drag, not a click
            const hit = this.findUnder(event.clientX, event.clientY);
            if (hit?.kind === 'pin') { this.pin?.set(null); this.hover = null; }
            else if (hit) this.goTo(hit);
            else this.dropPin(event.clientX, event.clientY);
        });
        canvas.addEventListener('wheel', event => {
            event.preventDefault();
            // zoom around the point under the mouse
            const [wx, wz] = this.toWorld(event.clientX, event.clientY);
            this.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.scale * Math.exp(-event.deltaY * 0.0015)));
            const [nx, nz] = this.toWorld(event.clientX, event.clientY);
            this.centerX += wx - nx;
            this.centerZ += wz - nz;
        }, { passive: false });
    }

    // ---------- SCREEN <-> WORLD ----------

    private toScreen(x: number, z: number): [number, number] {
        return [(x - this.centerX) * this.scale + this.canvas.width / 2, (z - this.centerZ) * this.scale + this.canvas.height / 2];
    }

    private toWorld(sx: number, sy: number): [number, number] {
        return [(sx - this.canvas.width / 2) / this.scale + this.centerX, (sy - this.canvas.height / 2) / this.scale + this.centerZ];
    }

    // ---------- CLICKING ----------

    // Is the mouse on your pin (anywhere from its tip to its head)?
    private onPin(sx: number, sy: number, reach: number): boolean {
        const pin = this.pin?.target;
        if (!pin) return false;
        const [px, py] = this.toScreen(pin.x, pin.z);
        return Math.hypot(px - sx, sy - Math.max(py - 18, Math.min(py - 4, sy))) < reach;
    }

    private findUnder(sx: number, sy: number): Hover | null {
        const [x, z] = this.toWorld(sx, sy);
        const reach = HIT_PIXELS / this.scale;
        let best: Hover | null = null, bestDistance = reach;

        // your pin is on top of everything
        const pin = this.pin?.target;
        if (pin && this.onPin(sx, sy, 12)) return { kind: 'pin', x: pin.x, z: pin.z };
        // properties and race flags first: they sit on top
        for (const property of allProperties()) {
            const [px, py] = this.toScreen(property.x, property.z);
            if (Math.hypot(px - sx, py - sy) < 13) return { kind: 'property', property, x: property.x, z: property.z };
        }
        if (this.jump) {
            const [jx, jy] = this.toScreen(this.jump.point.x, this.jump.point.z);
            if (Math.hypot(jx - sx, jy - sy) < 13) return { kind: 'jump', x: this.jump.point.x, z: this.jump.point.z };
        }
        for (const challenge of this.challenges()) {
            if (challenge.park && !challenge.daily && this.scale < PARK_MARKERS) continue;
            const [cx, cy] = this.toScreen(challenge.x, challenge.z);
            if (Math.hypot(cx - sx, cy - sy) < 10) return { kind: 'challenge', challenge, x: challenge.x, z: challenge.z };
        }
        for (const race of this.races?.races ?? []) {
            const [sx0, sy0] = this.toScreen(race.start.x, race.start.z);
            if (Math.hypot(sx0 - sx, sy0 - sy) < 13) return { kind: 'race', race, x: race.start.x, z: race.start.z };
        }

        // lifts first get a small head start: they are thin lines
        for (const lift of this.lifts) {
            const near = nearestOnLine(lift.points, x, z);
            if (near && near.distance * 1.3 < bestDistance) {
                bestDistance = near.distance * 1.3;
                best = { kind: 'lift', lift, x: near.x, z: near.z };
            }
        }
        for (const shape of this.ground.shapes) {
            if (shape.piste.area) {
                if (bestDistance === reach && insideOutline(shape.points, x, z)) {
                    best = { kind: 'piste', shape: this.ground.runIn(shape, x, z).shape, x, z, dirX: 0, dirZ: 0 };
                }
                continue;
            }
            const near = nearestOnLine(shape.points, x, z);
            if (near && near.distance < bestDistance) {
                bestDistance = near.distance;
                best = { kind: 'piste', shape, x: near.x, z: near.z, dirX: near.dirX, dirZ: near.dirZ };
            }
        }
        return best;
    }

    private goTo(hit: Hover) {
        if (hit.kind === 'pin') return;
        if (hit.kind === 'race') {
            this.races?.goToStart(hit.race);
            this.setOpen(false);
            return;
        }
        if (hit.kind === 'jump') {
            this.jump?.goToStart();
            this.setOpen(false);
            return;
        }
        if (hit.kind === 'challenge') {
            // up the slope from it, facing it: a run-in to get your speed up
            const c = hit.challenge;
            const back = c.kind === 'speed' ? 160 : c.park ? 30 : 70;
            let spot = { x: c.x - c.dx * back, z: c.z - c.dz * back, heading: Math.atan2(c.dx, c.dz) * 180 / Math.PI };
            if (!this.ground.hasRoom(spot.x, spot.z)) spot = this.ground.skiSpotNear(spot.x, spot.z);
            placePlayer(spot.x, spot.z, spot.heading);
            resetSkiTracks();
            snapCamera();
            this.setOpen(false);
            return;
        }
        // (any property: to buy one you need to get to its door)
        if (hit.kind === 'property') {
            this.properties?.goTo(hit.property);
            this.setOpen(false);
            return;
        }
        let spot: { x: number; z: number; heading: number };
        if (hit.kind === 'lift') {
            const [tx, tz] = this.ground.topOf(hit.lift);
            spot = this.ground.skiSpotNear(tx, tz);
        } else {
            // face down the piste (whichever way along it goes downhill)
            let dirX = hit.dirX, dirZ = hit.dirZ;
            if (dirX || dirZ) {
                const ahead = this.ground.baseHeight(hit.x + dirX * 10, hit.z + dirZ * 10);
                const behind = this.ground.baseHeight(hit.x - dirX * 10, hit.z - dirZ * 10);
                if (ahead > behind) { dirX = -dirX; dirZ = -dirZ; }
                spot = { x: hit.x, z: hit.z, heading: Math.atan2(dirX, dirZ) * 180 / Math.PI };
            } else {
                spot = { x: hit.x, z: hit.z, heading: this.ground.downhillHeading(hit.x, hit.z) };
            }
        }
        // (never inside a building: then the nearest clear piste spot)
        if (!this.ground.hasRoom(spot.x, spot.z)) spot = this.ground.skiSpotNear(spot.x, spot.z);
        placePlayer(spot.x, spot.z, spot.heading);
        resetSkiTracks();
        snapCamera();
        this.setOpen(false);
    }

    // ---------- THE PAINTED MOUNTAINS (made once) ----------

    private paintBackground(forest: Float32Array): HTMLCanvasElement {
        const g = this.ground.resort.terrain;
        const { columns, rows, spacing } = g;
        const h = g.heights;
        const at = (c: number, r: number) => h[Math.min(rows - 1, Math.max(0, r)) * columns + Math.min(columns - 1, Math.max(0, c))];

        const canvas = document.createElement('canvas');
        canvas.width = columns;
        canvas.height = rows;
        const ctx = canvas.getContext('2d')!;
        const image = ctx.createImageData(columns, rows);
        const px = image.data;

        // light from the north-west, fairly low (x east, z south)
        let lx = -1, ly = 1.1, lz = -1;
        const ll = Math.hypot(lx, ly, lz);
        lx /= ll; ly /= ll; lz /= ll;

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < columns; c++) {
                const i = r * columns + c;
                const height = h[i];
                const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * spacing);
                const dz = (at(c, r + 1) - at(c, r - 1)) / (2 * spacing);
                const nl = Math.hypot(dx, 1, dz);
                const nx = -dx / nl, ny = 1 / nl, nz = -dz / nl;
                const light = Math.max(0, nx * lx + ny * ly + nz * lz);
                const shade = 0.45 + 0.62 * light;

                // snow, slightly blue in the shade
                let red = 236 * shade + 8, green = 241 * shade + 9, blue = 250 * shade + 14;
                // bare rock where it's too steep for snow
                const rock = Math.min(1, Math.max(0, (0.8 - ny) / 0.12));
                if (rock > 0) {
                    red += (150 * shade - red) * rock;
                    green += (138 * shade - green) * rock;
                    blue += (128 * shade - blue) * rock;
                }
                // forest: dark green, snow showing between the trees
                const trees = forest[i] * 0.85;
                if (trees > 0) {
                    red += (52 * shade - red) * trees;
                    green += (86 * shade - green) * trees;
                    blue += (64 * shade - blue) * trees;
                }
                // 100 m contour lines (every 500 m a little stronger)
                const band = Math.floor(height / 100);
                if (band !== Math.floor(at(c + 1, r) / 100) || band !== Math.floor(at(c, r + 1) / 100)) {
                    const strong = Math.floor(height / 500) !== Math.floor(at(c + 1, r) / 500) || Math.floor(height / 500) !== Math.floor(at(c, r + 1) / 500);
                    const k = strong ? 0.8 : 0.9;
                    red *= k; green *= k * 1.0; blue *= k * 1.02;
                }
                px[i * 4] = red;
                px[i * 4 + 1] = green;
                px[i * 4 + 2] = blue;
                px[i * 4 + 3] = 255;
            }
        }
        ctx.putImageData(image, 0, 0);

        // Polygons on top, in map pixels (one per grid point)
        const toPixel = ([x, z]: Point): [number, number] => [(x - g.minX) / spacing + 0.5, (z - g.minZ) / spacing + 0.5];
        const fillPolygons = (polygons: Polygon[], fill: string, stroke?: string) => {
            ctx.fillStyle = fill;
            for (const polygon of polygons) {
                ctx.beginPath();
                for (const ring of [polygon.outer, ...polygon.holes]) {
                    ring.forEach((p, k) => {
                        const [x, y] = toPixel(p);
                        if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
                    });
                    ctx.closePath();
                }
                ctx.fill('evenodd');
                if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
            }
        };
        const resort = this.ground.resort;
        fillPolygons(resort.glaciers, 'rgba(160, 205, 235, 0.28)', 'rgba(110, 160, 200, 0.35)');
        fillPolygons(resort.water, 'rgb(112, 160, 205)', 'rgb(80, 125, 170)');
        fillPolygons(resort.buildings.map(b => ({ outer: b.outline, holes: [] })), 'rgb(120, 100, 90)');
        return canvas;
    }

    // ---------- DRAWING (every frame while open) ----------

    private legendRows(): string {
        const used = new Set(this.ground.shapes.map(s => s.info.difficulty));
        return (Object.keys(LEVEL_NAMES) as Difficulty[])
            .filter(level => used.has(level))
            .map(level => `<div><span class="legend-piste" style="background:${COLORS[level]}"></span>${LEVEL_NAMES[level]}</div>`)
            .join('');
    }

    // For the mini map: the mountains of the ski area (where the pistes
    // and lifts are, and a margin around them) painted once into a
    // picture of their own; the lines go on top, fresh every frame
    // (drawLinesAround), so they stay sharp
    renderMountains(maxPixels: number): { image: HTMLCanvasElement; minX: number; minZ: number; scale: number } {
        let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
        const take = (points: Point[]) => {
            for (const [x, z] of points) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
            }
        };
        for (const shape of this.ground.shapes) take(shape.points);
        for (const lift of this.lifts) take(lift.points);
        const MARGIN = 1500;
        const g = this.ground.resort.terrain;
        minX = Math.max(g.minX, minX - MARGIN); minZ = Math.max(g.minZ, minZ - MARGIN);
        maxX = Math.min(g.minX + (g.columns - 1) * g.spacing, maxX + MARGIN);
        maxZ = Math.min(g.minZ + (g.rows - 1) * g.spacing, maxZ + MARGIN);
        const scale = Math.min(0.3, Math.sqrt(maxPixels / ((maxX - minX) * (maxZ - minZ))));

        const image = document.createElement('canvas');
        image.width = Math.ceil((maxX - minX) * scale);
        image.height = Math.ceil((maxZ - minZ) * scale);
        this.drawInto(image, minX + image.width / 2 / scale, minZ + image.height / 2 / scale, scale, () => this.drawMountains());
        return { image, minX, minZ, scale };
    }

    // For the mini map: the pistes and lifts around a point, drawn into
    // its canvas (already turned and clipped by the mini map)
    drawLinesAround(target: HTMLCanvasElement, centerX: number, centerZ: number, scale: number) {
        this.drawInto(target, centerX, centerZ, scale, () => {
            this.drawBorder();
            this.drawPistes();
            this.drawLifts();
            this.drawTaxis(1.4);
            this.drawChallenges(1.2);
            this.drawGuide(1.3);
            this.drawJob(1.3);
            this.drawWay(true);
            this.drawPin(true);
        });
    }

    // Use this map's drawing code on another canvas, then switch back
    private drawInto(target: HTMLCanvasElement, centerX: number, centerZ: number, scale: number, draw: () => void) {
        const saved = { canvas: this.canvas, ctx: this.ctx, centerX: this.centerX, centerZ: this.centerZ, scale: this.scale, hover: this.hover };
        this.canvas = target;
        this.ctx = target.getContext('2d')!;
        this.centerX = centerX;
        this.centerZ = centerZ;
        this.scale = scale;
        this.hover = null;
        this.names = false;
        draw();
        Object.assign(this, saved);
        this.names = true;
    }

    private drawMountains() {
        const ctx = this.ctx;
        ctx.fillStyle = '#26323f';
        ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        const g = this.ground.resort.terrain;
        const [ox, oy] = this.toScreen(g.minX - g.spacing / 2, g.minZ - g.spacing / 2);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(this.background, ox, oy, g.columns * g.spacing * this.scale, g.rows * g.spacing * this.scale);
    }

    update(dt: number) {
        this.time += dt;
        const canvas = this.canvas;
        if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
        }
        // the painted mountains
        this.drawMountains();
        this.drawTownPlan();
        this.drawBorder();

        this.drawPistes();
        this.drawLifts();
        this.drawStreetNames();
        this.drawPlaces();
        this.drawPeaks();
        this.drawPisteNumbers();
        this.drawChallenges();
        this.drawRaces();
        this.drawProperties();
        this.drawTaxis();
        this.drawGuide();
        this.drawJump();
        this.drawJob();
        this.drawWay();
        this.drawPin();
        this.drawPlayer();
        this.drawHover();
    }

    // Is any of this line on the canvas? (each line's box is worked out
    // once; lines off the canvas aren't drawn at all)
    private readonly boxes = new WeakMap<Point[], number[]>();
    private inView(points: Point[]): boolean {
        let box = this.boxes.get(points);
        if (!box) {
            box = [Infinity, Infinity, -Infinity, -Infinity];
            for (const [x, z] of points) {
                box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z);
                box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z);
            }
            this.boxes.set(points, box);
        }
        const margin = 60 / this.scale;     // (wide lines and station squares)
        const [left, top] = this.toWorld(0, 0), [right, bottom] = this.toWorld(this.canvas.width, this.canvas.height);
        return box[2] > left - margin && box[0] < right + margin && box[3] > top - margin && box[1] < bottom + margin;
    }

    private pathLine(points: Point[]) {
        const ctx = this.ctx;
        ctx.beginPath();
        points.forEach((p, i) => {
            const [x, y] = this.toScreen(p[0], p[1]);
            if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
    }

    private drawPistes() {
        const ctx = this.ctx;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        // wide pistes as on a real map, never thinner than 2.5 px
        const width = (shape: PisteShape) => Math.max(2.5, shape.half * 1.3 * this.scale);

        // areas (wide slopes drawn as outlines) first, softly filled
        for (const shape of this.ground.shapes) {
            if (!this.inView(shape.points)) continue;
            if (!shape.piste.area) continue;
            const colour = this.slopeColour(shape);
            this.pathLine(shape.points);
            ctx.closePath();
            ctx.globalAlpha = 0.28;
            if (typeof colour === 'string') {
                ctx.fillStyle = colour;
                ctx.fill();
            } else {
                ctx.save();
                ctx.clip();
                const [sx, sy] = this.toScreen(colour.x, colour.z);
                ctx.imageSmoothingEnabled = true;
                ctx.drawImage(colour.picture, sx, sy, colour.picture.width * SLOPE_PIXEL * this.scale, colour.picture.height * SLOPE_PIXEL * this.scale);
                ctx.restore();
            }
            ctx.globalAlpha = 1;
        }
        // a white edge under every piste so they stand out on the rock
        for (const shape of this.ground.shapes) {
            if (!this.inView(shape.points)) continue;
            if (shape.piste.area) continue;
            this.pathLine(shape.points);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = width(shape) + 2.5;
            ctx.setLineDash([]);
            ctx.stroke();
        }
        // easiest first, so the harder runs show where they overlap
        const order: Difficulty[] = ['green', 'blue', 'red', 'black', 'route', 'park'];
        const shapes = this.ground.shapes.filter(s => !s.piste.area && this.inView(s.points))
            .sort((a, b) => order.indexOf(a.info.difficulty) - order.indexOf(b.info.difficulty));
        for (const shape of shapes) {
            const highlighted = this.hover?.kind === 'piste' && this.hover.shape === shape;
            this.pathLine(shape.points);
            ctx.strokeStyle = COLORS[shape.info.difficulty];
            ctx.lineWidth = width(shape) + (highlighted ? 3 : 0);
            // ungroomed ski routes are dashed, as on the real maps
            ctx.setLineDash(shape.groomed ? [] : [width(shape) * 1.6, width(shape) * 1.2]);
            ctx.stroke();
        }
        ctx.setLineDash([]);
    }

    // A wide slope's colour: that of the runs down it. Of more than one
    // colour: a small picture of it, each spot in the colour of the run
    // you're on there (worked out once)
    private readonly slopeColours = new WeakMap<PisteShape, string | { picture: HTMLCanvasElement; x: number; z: number }>();
    private slopeColour(shape: PisteShape) {
        let colour = this.slopeColours.get(shape);
        if (colour) return colour;
        const kinds = new Set((shape.runs?.length ? shape.runs : [shape]).map(run => run.info.difficulty));
        if (shape.piste.name) kinds.add(shape.info.difficulty);
        if (kinds.size === 1) colour = COLORS[[...kinds][0]];
        else {
            let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
            for (const [x, z] of shape.points) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
            const picture = document.createElement('canvas');
            picture.width = Math.ceil((maxX - minX) / SLOPE_PIXEL) + 1;
            picture.height = Math.ceil((maxZ - minZ) / SLOPE_PIXEL) + 1;
            const ctx = picture.getContext('2d')!;
            for (let r = 0; r < picture.height; r++) for (let c = 0; c < picture.width; c++) {
                ctx.fillStyle = COLORS[this.ground.runIn(shape, minX + (c + 0.5) * SLOPE_PIXEL, minZ + (r + 0.5) * SLOPE_PIXEL).shape.info.difficulty];
                ctx.fillRect(c, r, 1, 1);
            }
            colour = { picture, x: minX, z: minZ };
        }
        this.slopeColours.set(shape, colour);
        return colour;
    }

    // The Swiss–Italian border: a dash-dot line, as on real maps
    private drawBorder() {
        const ctx = this.ctx;
        const line = borderLine() as Point[];
        if (line.length < 2) return;
        this.pathLine(line);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = 5;
        ctx.setLineDash([]);
        ctx.stroke();
        this.pathLine(line);
        ctx.strokeStyle = '#b0203a';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([12, 4, 2, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
    }

    private drawLifts() {
        const ctx = this.ctx;
        for (const lift of this.lifts) {
            if (!this.inView(lift.points)) continue;
            const highlighted = this.hover?.kind === 'lift' && this.hover.lift === lift;
            const a = lift.points[0], b = lift.points[lift.points.length - 1];
            // a straight line between the stations (lifts are straight;
            // railways follow their track)
            const line = lift.type === 'railway' || lift.type === 'funicular' ? lift.points : [a, b];
            this.pathLine(line);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.lineWidth = highlighted ? 6 : 4;
            ctx.setLineDash([]);
            ctx.stroke();
            this.pathLine(line);
            ctx.strokeStyle = lift.underground ? '#555' : '#141414';
            ctx.lineWidth = highlighted ? 3.5 : 1.8;
            if (lift.underground || lift.type === 'railway') ctx.setLineDash([6, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
            // stations
            for (const [x, z] of [a, b]) {
                const [sx, sy] = this.toScreen(x, z);
                ctx.fillStyle = '#141414';
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = 1.5;
                ctx.fillRect(sx - 3.5, sy - 3.5, 7, 7);
                ctx.strokeRect(sx - 3.5, sy - 3.5, 7, 7);
            }
            // names of the big lifts when zoomed in enough to read them
            const length = Math.hypot(b[0] - a[0], b[1] - a[1]) * this.scale;
            if (this.names && lift.name && length > 140) {
                const [ax, ay] = this.toScreen(a[0], a[1]);
                const [bx, by] = this.toScreen(b[0], b[1]);
                let angle = Math.atan2(by - ay, bx - ax);
                if (angle > Math.PI / 2) angle -= Math.PI;
                if (angle < -Math.PI / 2) angle += Math.PI;
                ctx.save();
                ctx.translate((ax + bx) / 2, (ay + by) / 2);
                ctx.rotate(angle);
                ctx.font = 'bold 11px Arial, Helvetica, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.lineWidth = 3;
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
                ctx.strokeText(lift.name, 0, -4);
                ctx.fillStyle = '#141414';
                ctx.fillText(lift.name, 0, -4);
                ctx.restore();
            }
        }
    }


    // ---------- THE TOWN PLAN (zoomed in on the village) ----------

    // How much of the town plan shows: 0 zoomed out, 1 from a little past TOWN_PLAN
    private townAmount(): number {
        return Math.max(0, Math.min(1, (this.scale - TOWN_PLAN) / (TOWN_PLAN * 0.6)));
    }

    private drawTownPlan() {
        const amount = this.townAmount();
        if (!amount) return;
        const ctx = this.ctx;
        ctx.save();
        ctx.globalAlpha = amount;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        // streets: a darker edge, then the street itself (footpaths thinner)
        const main = (st: Street) => st.width >= 3.5 && st.kind !== 'footway' && st.kind !== 'steps' && st.kind !== 'path';
        const visible = this.streets.filter(st => this.inView(st.points));
        for (const pass of [0, 1]) {
            for (const st of visible) {
                const width = Math.max(main(st) ? 3 : 1.5, st.width * this.scale);
                this.pathLine(st.points);
                ctx.strokeStyle = pass ? (main(st) ? '#fbfaf6' : '#eeeae2') : 'rgba(90, 84, 78, 0.75)';
                ctx.lineWidth = pass ? width : width + 2;
                ctx.setLineDash(!main(st) && pass ? [Math.max(2, 3 * this.scale), Math.max(2, 2 * this.scale)] : []);
                ctx.stroke();
            }
        }
        ctx.setLineDash([]);
        // houses: sharp outlines
        ctx.fillStyle = 'rgb(196, 170, 150)';
        ctx.strokeStyle = 'rgb(120, 96, 82)';
        ctx.lineWidth = 1;
        for (const b of this.ground.resort.buildings) {
            if (!this.inView(b.outline)) continue;
            this.pathLine(b.outline);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
        ctx.restore();
    }

    // Street names along the streets (each name once per stretch of screen)
    private drawStreetNames() {
        if (this.scale < STREET_NAMES || !this.streets.length) return;
        const ctx = this.ctx;
        const size = Math.round(Math.min(14, 9 + this.scale * 1.2));
        ctx.font = `bold ${size}px Arial, Helvetica, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const placed: { x: number; y: number; name: string; r: number }[] = [];
        // (longest streets first: they get the best spots)
        const named = this.streets.filter(st => st.name && this.inView(st.points))
            .map(st => ({ st, length: lineLength(st.points) }))
            .sort((a, b) => b.length - a.length);
        for (const { st, length } of named) {
            const width = ctx.measureText(st.name).width;
            // a label every 400 px along the street, if it fits
            const every = 400 / this.scale;
            for (let at = Math.min(length / 2, every / 2); at < length; at += every) {
                const spot = pointAlong(st.points, at);
                if (!spot) continue;
                const [sx, sy] = this.toScreen(spot.x, spot.z);
                if (sx < 0 || sy < 0 || sx > this.canvas.width || sy > this.canvas.height) continue;
                // (the straight stretch around it must be long enough for the name)
                if (spot.segment * this.scale < width * 0.6) continue;
                const r = width / 2 + 6;
                if (placed.some(p => Math.hypot(p.x - sx, p.y - sy) < p.r + r * 0.5 || (p.name === st.name && Math.hypot(p.x - sx, p.y - sy) < 300))) continue;
                placed.push({ x: sx, y: sy, name: st.name, r });
                let angle = Math.atan2(spot.dirZ, spot.dirX);
                if (angle > Math.PI / 2) angle -= Math.PI;
                if (angle < -Math.PI / 2) angle += Math.PI;
                ctx.save();
                ctx.translate(sx, sy);
                ctx.rotate(angle);
                ctx.lineWidth = 3.5;
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
                ctx.strokeText(st.name, 0, 0);
                ctx.fillStyle = '#3c3530';
                ctx.fillText(st.name, 0, 0);
                ctx.restore();
            }
        }
    }

    // Shops, restaurants, hotels...: a coloured dot and the name
    private drawPlaces() {
        // (the sports shops show as soon as the town plan does: that's
        // where you buy your gear; everything else closer in)
        if (this.scale < TOWN_PLAN || !this.places.length) return;
        const ctx = this.ctx;
        ctx.font = '11px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const placed: [number, number, number][] = [];
        const shopsFirst = [...this.places].sort((a, b) => (b.kind === 'sports' ? 1 : 0) - (a.kind === 'sports' ? 1 : 0));
        for (const place of shopsFirst) {
            if (this.scale < PLACE_NAMES && place.kind !== 'sports') continue;
            const [sx, sy] = this.toScreen(place.point[0], place.point[1]);
            if (sx < -10 || sy < -10 || sx > this.canvas.width + 10 || sy > this.canvas.height + 10) continue;
            const width = ctx.measureText(place.name).width;
            if (placed.some(([px, py, pw]) => sy > py - 14 && sy < py + 14 && sx < px + pw + 10 && sx + width + 14 > px)) continue;
            placed.push([sx, sy, width + 14]);
            ctx.beginPath();
            ctx.arc(sx, sy, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = PLACE_COLORS[place.kind] ?? '#666';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#fff';
            ctx.stroke();
            ctx.lineWidth = 3;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.strokeText(place.name, sx + 8, sy);
            ctx.fillStyle = '#2a2420';
            ctx.fillText(place.name, sx + 8, sy);
        }
    }


    // Race starts: a flag in a circle (gold, silver or bronze once you've
    // won a medal there, grey while it's locked); the hovered race's course
    private drawRaces() {
        if (!this.races) return;
        const ctx = this.ctx;
        const hovered = this.hover?.kind === 'race' ? this.hover.race : null;
        if (hovered) {
            this.pathLine(hovered.line);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
            ctx.lineWidth = 7;
            ctx.setLineDash([]);
            ctx.stroke();
            this.pathLine(hovered.line);
            ctx.strokeStyle = '#f5bd35';
            ctx.lineWidth = 3.5;
            ctx.setLineDash([10, 6]);
            ctx.stroke();
            ctx.setLineDash([]);
            const [fx, fy] = this.toScreen(hovered.line[hovered.line.length - 1][0], hovered.line[hovered.line.length - 1][1]);
            ctx.fillStyle = '#141414';
            ctx.fillRect(fx - 6, fy - 6, 12, 12);
            ctx.fillStyle = '#fff';
            ctx.fillRect(fx - 6, fy - 6, 6, 6);
            ctx.fillRect(fx, fy, 6, 6);
        }
        for (const { race, locked, record } of this.races.mapRaces()) {
            const [sx, sy] = this.toScreen(race.start.x, race.start.z);
            if (sx < -20 || sy < -20 || sx > this.canvas.width + 20 || sy > this.canvas.height + 20) continue;
            const medal = record ? ['#f5bd35', '#c9ced6', '#c58a4a'][record.place - 1] : undefined;
            ctx.beginPath();
            ctx.arc(sx, sy, race === hovered ? 12 : 10, 0, Math.PI * 2);
            ctx.fillStyle = locked ? '#8a9099' : medal ?? '#ffffff';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#141414';
            ctx.stroke();
            // the flag
            ctx.strokeStyle = '#141414';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(sx - 3, sy + 6);
            ctx.lineTo(sx - 3, sy - 6);
            ctx.stroke();
            ctx.fillStyle = locked ? '#3a3f46' : '#d61e22';
            ctx.beginPath();
            ctx.moveTo(sx - 3, sy - 6);
            ctx.lineTo(sx + 6, sy - 3);
            ctx.lineTo(sx - 3, sy);
            ctx.closePath();
            ctx.fill();
        }
    }


    // Properties: a little house (gold: yours, white: for sale)
    private drawProperties() {
        const ctx = this.ctx;
        for (const p of allProperties()) {
            const [sx, sy] = this.toScreen(p.x, p.z);
            if (sx < -20 || sy < -20 || sx > this.canvas.width + 20 || sy > this.canvas.height + 20) continue;
            const mine = ownsProperty(p.id);
            const hovered = this.hover?.kind === 'property' && this.hover.property === p;
            ctx.beginPath();
            ctx.arc(sx, sy, hovered ? 12 : 10, 0, Math.PI * 2);
            ctx.fillStyle = mine ? '#f5bd35' : '#ffffff';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#141414';
            ctx.stroke();
            // the house
            ctx.fillStyle = mine ? '#141414' : '#c8161d';
            ctx.beginPath();
            ctx.moveTo(sx - 6, sy - 0.5);
            ctx.lineTo(sx, sy - 6.5);
            ctx.lineTo(sx + 6, sy - 0.5);
            ctx.closePath();
            ctx.fill();
            ctx.fillRect(sx - 4.2, sy - 1, 8.4, 6.5);
        }
    }

    // Taxis: a little yellow car pointing the way it drives (yours: with a
    // gold ring, at any zoom; the others only once the village is big
    // enough to tell them apart)
    private drawTaxis(size = 1) {
        const ctx = this.ctx;
        for (const taxi of this.taxis()) {
            if (!taxi.yours && this.scale < 0.2) continue;
            const [sx, sy] = this.toScreen(taxi.x, taxi.z);
            if (sx < -20 || sy < -20 || sx > this.canvas.width + 20 || sy > this.canvas.height + 20) continue;
            const k = size * (taxi.yours ? 1.3 : 1);
            if (taxi.yours) {
                const pulse = (this.time * 0.9) % 1;
                ctx.beginPath();
                ctx.arc(sx, sy, (11 + pulse * 6) * size, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(245, 189, 53, ${1 - pulse * 0.7})`;
                ctx.lineWidth = 3;
                ctx.stroke();
            }
            ctx.save();
            ctx.translate(sx, sy);
            ctx.rotate(Math.atan2(Math.cos(taxi.heading), Math.sin(taxi.heading)));
            ctx.scale(k, k);
            // the body, the windscreen at the front, the roof sign
            ctx.beginPath();
            ctx.roundRect(-7, -4, 14, 8, 2.5);
            ctx.fillStyle = '#ffd23c';
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = '#141414';
            ctx.stroke();
            ctx.fillStyle = '#26323f';
            ctx.fillRect(2.2, -3, 2.6, 6);
            ctx.fillStyle = '#141414';
            ctx.fillRect(-2, -1.4, 2.6, 2.8);
            ctx.restore();
        }
    }

    // Your job's target: a gold pin with a pulse (pinned to the rim of
    // the mini map when it's further away than the mini map shows)
    // The mountain guide: a red figure-dot with GUIDE beside it
    private drawGuide(size = 1) {
        const point = this.guidePoint();
        if (!point) return;
        const [sx, sy] = this.toScreen(point.x, point.z);
        if (sx < -20 || sy < -20 || sx > this.canvas.width + 20 || sy > this.canvas.height + 20) return;
        const ctx = this.ctx;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(size, size);
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#d8262c';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        // (no label on the turning mini-map: it would come out mirrored)
        if (size > 1) { ctx.restore(); return; }
        ctx.font = 'bold 11px Arial, Helvetica, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(20, 20, 20, 0.85)';
        ctx.strokeText('GUIDE', 10, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('GUIDE', 10, 0);
        ctx.restore();
    }

    // The ski jump: a blue dot with SKI JUMP beside it
    // Speed traps (orange, with a speed chevron) and jump zones (blue,
    // with a ramp), three little dots for the stars you have
    private drawChallenges(size = 1) {
        const ctx = this.ctx;
        const hovered = this.hover?.kind === 'challenge' ? this.hover.challenge : null;
        for (const c of this.challenges()) {
            if (c.park && !c.daily && this.scale < PARK_MARKERS) continue;
            const [sx, sy] = this.toScreen(c.x, c.z);
            if (sx < -20 || sy < -20 || sx > this.canvas.width + 20 || sy > this.canvas.height + 20) continue;
            const r = (c.park ? 5.5 : 7.5) * size * (c === hovered ? 1.25 : 1);
            if (c.daily) {
                // a pulsing gold ring: today's challenge
                const pulse = (this.time * 0.8) % 1;
                ctx.beginPath();
                ctx.arc(sx, sy, r + 4 + pulse * 8 * size, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(245, 197, 66, ${0.9 * (1 - pulse)})`;
                ctx.lineWidth = 2.5;
                ctx.stroke();
                ctx.beginPath();
                ctx.arc(sx, sy, r + 3, 0, Math.PI * 2);
                ctx.strokeStyle = '#f5c542';
                ctx.lineWidth = 2.5;
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(sx, sy, r, 0, Math.PI * 2);
            ctx.fillStyle = c.kind === 'speed' ? '#f06e14' : '#2d6fd6';
            ctx.fill();
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#ffffff';
            const k = r / 7.5;
            if (c.kind === 'speed') {
                // »
                ctx.lineWidth = 1.6 * k;
                ctx.beginPath();
                for (const o of [-2.2, 1.8]) {
                    ctx.moveTo(sx + (o - 1.5) * k, sy - 3 * k);
                    ctx.lineTo(sx + (o + 1.5) * k, sy);
                    ctx.lineTo(sx + (o - 1.5) * k, sy + 3 * k);
                }
                ctx.stroke();
            } else {
                // a kicker: a ramp rising to the right
                ctx.beginPath();
                ctx.moveTo(sx - 4 * k, sy + 3 * k);
                ctx.lineTo(sx + 4 * k, sy + 3 * k);
                ctx.lineTo(sx + 4 * k, sy - 2.5 * k);
                ctx.closePath();
                ctx.fill();
            }
            if (c.park && size > 1) continue;
            for (let i = 0; i < 3; i++) {
                ctx.beginPath();
                ctx.arc(sx + (i - 1) * 4.2 * size, sy + r + 4 * size, 1.7 * size, 0, Math.PI * 2);
                ctx.fillStyle = i < c.stars ? '#f5c542' : 'rgba(20, 20, 20, 0.55)';
                ctx.fill();
            }
        }
    }

    private drawJump() {
        if (!this.jump) return;
        const [sx, sy] = this.toScreen(this.jump.point.x, this.jump.point.z);
        if (sx < -20 || sy < -20 || sx > this.canvas.width + 20 || sy > this.canvas.height + 20) return;
        const ctx = this.ctx;
        ctx.beginPath();
        ctx.arc(sx, sy, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#1d3f8f';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.font = 'bold 11px Arial, Helvetica, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(20, 20, 20, 0.85)';
        ctx.strokeText('SKI JUMP', sx + 10, sy);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('SKI JUMP', sx + 10, sy);
    }

    private drawJob(size = 1) {
        const target = this.jobTarget();
        if (!target) return;
        let [sx, sy] = this.toScreen(target.x, target.z);
        const cx = this.canvas.width / 2, cy = this.canvas.height / 2;
        if (size > 1) {
            const r = Math.min(cx, cy) - 12 * size, d = Math.hypot(sx - cx, sy - cy);
            if (d > r) { sx = cx + (sx - cx) * r / d; sy = cy + (sy - cy) * r / d; }
        }
        const ctx = this.ctx;
        const pulse = (this.time * 0.8) % 1;
        ctx.beginPath();
        ctx.arc(sx, sy, (8 + pulse * 16) * size, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 210, 60, ${1 - pulse})`;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(size, size);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-3, -6, -9, -10, -9, -16);
        ctx.arc(0, -16, 9, Math.PI, 0);
        ctx.bezierCurveTo(9, -10, 3, -6, 0, 0);
        ctx.fillStyle = '#ffd23c';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#141414';
        ctx.stroke();
        ctx.fillStyle = '#141414';
        ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', 0, -15.5);
        ctx.restore();
    }

    // The way to your pin (directions.ts): along the pistes, dashed up the
    // lifts, dotted where there's neither; flying, straight there. On the
    // big map the steps are written down beside it too.
    private wayShown = '';
    private drawWay(mini = false) {
        const pin = this.pin?.target;
        const flying = player.inHeli || player.gliding || player.wingsuit;
        const way = pin && !flying ? this.pin!.way() : null;
        if (!mini) {
            const html = way?.listHtml() ?? '';
            if (html !== this.wayShown) {
                this.wayShown = html;
                const box = this.overlay.querySelector<HTMLDivElement>('.resort-map-way')!;
                box.innerHTML = html;
                box.classList.toggle('open', !!html);
            }
        }
        if (!pin || (mini && !way)) return;
        const ctx = this.ctx, size = mini ? 1.5 : 1;
        const lines: { kind: string; points: Point[] }[] = way
            ? way.lines().map(l => ({ kind: l.leg.kind, points: l.points }))
            : [{ kind: 'off', points: [[player.x, player.z], [pin.x, pin.z]] }];
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // (all the white edges first, so they never cut across the line)
        for (const pass of [0, 1]) {
            for (const { kind, points } of lines) {
                if (points.length < 2) continue;
                this.pathLine(points);
                ctx.setLineDash(kind === 'piste' ? [] : kind === 'off' ? [1, 9 * size] : [11 * size, 9 * size]);
                ctx.lineWidth = (pass ? 5 : 9) * size;
                ctx.strokeStyle = pass ? PIN_COLOUR : '#fff';
                ctx.stroke();
            }
        }
        ctx.restore();
    }

    // Your pin: on the big map a pin; on the mini map a dot, on the rim
    // while it's further off
    private drawPin(mini = false) {
        const pin = this.pin?.target;
        if (!pin) return;
        const ctx = this.ctx;
        let [sx, sy] = this.toScreen(pin.x, pin.z);
        if (mini) {
            const cx = this.canvas.width / 2, cy = this.canvas.height / 2;
            const r = cx - 13, d = Math.hypot(sx - cx, sy - cy);
            if (d > r) { sx = cx + (sx - cx) * r / d; sy = cy + (sy - cy) * r / d; }
            ctx.beginPath();
            ctx.arc(sx, sy, 10, 0, Math.PI * 2);
            ctx.fillStyle = PIN_COLOUR;
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = '#fff';
            ctx.stroke();
            return;
        }
        ctx.save();
        ctx.translate(sx, sy);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-3, -6, -10, -10, -10, -18);
        ctx.arc(0, -18, 10, Math.PI, 0);
        ctx.bezierCurveTo(10, -10, 3, -6, 0, 0);
        ctx.fillStyle = PIN_COLOUR;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, -18, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.lineWidth = 4;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(20, 20, 20, 0.85)';
        ctx.fillStyle = '#fff';
        const lines = [pin.label.toUpperCase(), this.pin!.describe()].filter(Boolean);
        if (player.inHeli) lines.push('CLOSE THE MAP, THEN G: AUTOPILOT');
        lines.forEach((line, i) => { ctx.strokeText(line, 0, 7 + i * 15); ctx.fillText(line, 0, 7 + i * 15); });
        ctx.restore();
    }

    private drawPeaks() {
        const ctx = this.ctx;
        ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        // only the higher peaks when zoomed out
        const minimum = this.scale < 0.1 ? 4000 : this.scale < 0.25 ? 3300 : 0;
        for (const peak of this.ground.resort.peaks) {
            const height = peak.height || this.ground.baseHeight(peak.point[0], peak.point[1]);
            if (height < minimum) continue;
            const [sx, sy] = this.toScreen(peak.point[0], peak.point[1]);
            if (sx < -100 || sy < -20 || sx > this.canvas.width + 20 || sy > this.canvas.height + 20) continue;
            ctx.fillStyle = '#2a2a2a';
            ctx.beginPath();
            ctx.moveTo(sx, sy - 5);
            ctx.lineTo(sx + 5, sy + 4);
            ctx.lineTo(sx - 5, sy + 4);
            ctx.closePath();
            ctx.fill();
            const text = `${peak.name} ${Math.round(height)}`;
            ctx.lineWidth = 3;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.strokeText(text, sx + 8, sy);
            ctx.fillStyle = '#2a2a2a';
            ctx.fillText(text, sx + 8, sy);
        }
    }

    // The piste's number in a circle of its colour (as on Zermatt's map)
    private drawPisteNumbers() {
        if (this.scale < 0.12) return;
        const ctx = this.ctx;
        ctx.font = 'bold 10px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const placed: [number, number][] = [];
        for (const shape of this.ground.shapes) {
            const ref = shape.piste.ref;
            if (!ref || shape.piste.area) continue;
            const total = shape.along[shape.along.length - 1];
            if (total * this.scale < 60) continue;
            // the point half-way along
            let k = 1;
            while (k < shape.along.length - 1 && shape.along[k] < total / 2) k++;
            const [sx, sy] = this.toScreen(shape.points[k][0], shape.points[k][1]);
            if (sx < 0 || sy < 0 || sx > this.canvas.width || sy > this.canvas.height) continue;
            if (placed.some(([px, py]) => Math.hypot(px - sx, py - sy) < 22)) continue;
            placed.push([sx, sy]);
            ctx.beginPath();
            ctx.arc(sx, sy, 9, 0, Math.PI * 2);
            ctx.fillStyle = COLORS[shape.info.difficulty];
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = '#fff';
            ctx.stroke();
            ctx.fillStyle = shape.info.difficulty === 'route' ? '#141414' : '#fff';
            ctx.fillText(ref, sx, sy + 0.5);
        }
    }

    private drawPlayer() {
        const ctx = this.ctx;
        const [x, y] = this.toScreen(player.x, player.z);
        const pulse = (this.time * 0.9) % 1;
        ctx.strokeStyle = `rgba(245, 189, 53, ${1 - pulse})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x, y, 10 + pulse * 22, 0, Math.PI * 2);
        ctx.stroke();

        // an arrow pointing where you're facing
        const h = player.heading * Math.PI / 180;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(Math.cos(h), Math.sin(h)));
        ctx.beginPath();
        ctx.moveTo(12, 0);
        ctx.lineTo(-8, 8);
        ctx.lineTo(-4, 0);
        ctx.lineTo(-8, -8);
        ctx.closePath();
        ctx.fillStyle = '#f5bd35';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.restore();
    }

    private drawHover() {
        const tag = this.overlay.querySelector<HTMLDivElement>('.resort-map-tag')!;
        const hit = this.hover;
        if (!hit) {
            tag.style.display = 'none';
            return;
        }
        const [sx, sy] = this.toScreen(hit.x, hit.z);
        let text: string;
        if (hit.kind === 'piste') {
            const kind = LEVEL_NAMES[hit.shape.info.difficulty] ?? '';
            text = `<b>${hit.shape.info.name || 'Piste'}</b> <span>${kind}</span><br>CLICK TO SKI FROM HERE`;
        } else if (hit.kind === 'pin') {
            text = '<b>Your pin</b><br>RIGHT-CLICK (OR CLICK) TO REMOVE IT';
        } else if (hit.kind === 'property') {
            const p = hit.property;
            const mine = ownsProperty(p.id);
            text = `<b>${p.name}</b> <span>${p.kind}</span><br>${p.where} · ${mine ? `YOURS${career.home === p.id ? ' · HOME' : ''}` : formatChf(p.price)}<br>${mine ? 'CLICK TO GO THERE' : 'FOR SALE · CLICK TO GO AND SEE IT'}`;
        } else if (hit.kind === 'challenge') {
            const c = hit.challenge;
            const unit = c.kind === 'speed' ? 'KM/H' : 'M';
            const stars = '★'.repeat(c.stars) + '☆'.repeat(3 - c.stars);
            text = `<b>${c.kind === 'speed' ? 'Speed trap' : 'Jump zone'}</b> <span>${c.name}${c.daily ? ' · TODAY\'S DAILY CHALLENGE' : ''}</span><br>${stars} · ${c.best ? `BEST ${Math.round(c.best)} ${unit}` : 'NOT DONE YET'} · STARS AT ${c.need.join(' / ')} ${unit}<br>CLICK TO GO TO THE RUN-IN`;
        } else if (hit.kind === 'jump') {
            text = `<b>Ski jump</b> <span>Event hill · Sunnegga</span><br>${this.jump?.label() ?? ''}<br>CLICK TO GO TO THE START`;
        } else if (hit.kind === 'race') {
            const info = this.races!.mapRaces().find(r => r.race === hit.race)!;
            const record = info.record ? `<br>YOUR BEST ${formatTime(info.record.best)} · ${placeName(info.record.place).toUpperCase()}` : '';
            text = `<b>${info.row.title}</b> <span>${info.row.name}</span><br>${info.row.detail}${record}<br>${info.locked ? `REACH LEVEL ${info.row.level} TO ENTER` : 'CLICK TO GO TO THE START'}`;
        } else {
            const top = Math.round(this.ground.topOf(hit.lift)[2]);
            text = `<b>${hit.lift.name || 'Lift'}</b> <span>${LIFT_NAMES[hit.lift.type] ?? 'Lift'} · top ${top} m</span><br>CLICK TO GO TO THE TOP`;
        }
        tag.innerHTML = text;
        tag.style.display = 'block';
        tag.style.left = `${sx + 14}px`;
        tag.style.top = `${sy - 14}px`;

        const ctx = this.ctx;
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#1b1b1b';
        ctx.stroke();
    }
}

// Dot colours of the places on the town plan
const PLACE_COLORS: Partial<Record<PlaceKind, string>> = {
    shop: '#8a4fd0', sports: '#2f6fe8', restaurant: '#e0352a', cafe: '#c8742a', bar: '#d4317a',
    bank: '#2aa84a', hotel: '#1f4e8c', hut: '#7a4a24', museum: '#555'
};

// ---------- GEOMETRY HELPERS ----------

function lineLength(points: Point[]): number {
    let total = 0;
    for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    return total;
}

// The point `distance` metres along a line, its direction and the length of that piece
function pointAlong(points: Point[], distance: number) {
    for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1], [bx, bz] = points[i];
        const length = Math.hypot(bx - ax, bz - az);
        if (distance <= length || i === points.length - 1) {
            const t = length ? Math.min(1, distance / length) : 0;
            return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, dirX: (bx - ax) / (length || 1), dirZ: (bz - az) / (length || 1), segment: length };
        }
        distance -= length;
    }
    return null;
}

// The nearest point on a line through `points`, with the line's direction there
function nearestOnLine(points: Point[], x: number, z: number) {
    let best: { x: number; z: number; distance: number; dirX: number; dirZ: number } | null = null;
    for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1], [bx, bz] = points[i];
        const sx = bx - ax, sz = bz - az;
        const lengthSq = sx * sx + sz * sz;
        if (lengthSq === 0) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * sx + (z - az) * sz) / lengthSq));
        const px = ax + sx * t, pz = az + sz * t;
        const distance = Math.hypot(x - px, z - pz);
        if (!best || distance < best.distance) {
            const length = Math.sqrt(lengthSq);
            best = { x: px, z: pz, distance, dirX: sx / length, dirZ: sz / length };
        }
    }
    return best;
}

function insideOutline(points: Point[], x: number, z: number): boolean {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i], [xj, zj] = points[j];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
}
