import { player, placePlayer } from '../player';
import { clearKeys } from '../input';
import { snapCamera } from '../camera';
import { resetSkiTracks } from '../effects/skiTracks';
import { isMenuOpen } from '../menu';
import { shareMapKeys, claimMapKey } from '../pisteMap';
import type { Difficulty } from '../world/maps';
import type { ResortGround, PisteShape } from './resortGround.ts';
import type { Lift, Point, Polygon } from './types.ts';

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
// or a lift to go to its top station.
// --------------------------------------------------

const COLORS: Record<Difficulty, string> = { green: '#2aa84a', blue: '#2f6fe8', red: '#e0352a', black: '#151515', park: '#f28a1e', route: '#f2b21e' };
const LEVEL_NAMES: Partial<Record<Difficulty, string>> = { green: 'BEGINNER', blue: 'EASY', red: 'INTERMEDIATE', black: 'DIFFICULT', route: 'SKI ROUTE (UNGROOMED)' };
const LIFT_NAMES: Record<string, string> = {
    cable_car: 'Cable car', gondola: 'Gondola', mixed_lift: 'Gondola & chairs', chair_lift: 'Chairlift',
    drag_lift: 'Drag lift', t_bar: 'T-bar', j_bar: 'Drag lift', platter: 'Platter lift', rope_tow: 'Rope tow',
    magic_carpet: 'Magic carpet', railway: 'Railway', funicular: 'Funicular'
};

const MIN_SCALE = 0.04;     // screen pixels per metre: whole resort
const MAX_SCALE = 3;        // close up
const HIT_PIXELS = 10;      // how close the mouse must be to a piste or lift

type Hover =
    | { kind: 'piste'; shape: PisteShape; x: number; z: number; dirX: number; dirZ: number }
    | { kind: 'lift'; lift: Lift; x: number; z: number };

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
                    <div><span class="legend-you"></span>YOU ARE HERE</div>
                </div>
                <div class="piste-map-close">DRAG TO MOVE · SCROLL TO ZOOM<br>CLICK A PISTE TO SKI IT<br>CLICK A LIFT TO GO TO THE TOP<br>M &nbsp;OR&nbsp; ESC &nbsp;TO CLOSE</div>
            </div>
            <div class="resort-map-tag"></div>
        `;
        document.querySelector('#hud')!.appendChild(this.overlay);
        this.canvas = this.overlay.querySelector('canvas')!;
        this.ctx = this.canvas.getContext('2d')!;

        this.listen();
        shareMapKeys(() => this.open);
    }

    isOpen(): boolean {
        return this.open;
    }

    // ---------- OPENING AND CLOSING ----------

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
        canvas.addEventListener('pointerdown', event => {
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
            this.dragging = false;
            if (this.dragMoved > 4) return;     // that was a drag, not a click
            const hit = this.findUnder(event.clientX, event.clientY);
            if (hit) this.goTo(hit);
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

    private findUnder(sx: number, sy: number): Hover | null {
        const [x, z] = this.toWorld(sx, sy);
        const reach = HIT_PIXELS / this.scale;
        let best: Hover | null = null, bestDistance = reach;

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
                    best = { kind: 'piste', shape, x, z, dirX: 0, dirZ: 0 };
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
            this.drawPistes();
            this.drawLifts();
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

        this.drawPistes();
        this.drawLifts();
        this.drawPeaks();
        this.drawPisteNumbers();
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
            this.pathLine(shape.points);
            ctx.closePath();
            ctx.globalAlpha = 0.28;
            ctx.fillStyle = COLORS[shape.info.difficulty];
            ctx.fill();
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

// ---------- GEOMETRY HELPERS ----------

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
