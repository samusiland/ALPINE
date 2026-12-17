import * as pc from 'playcanvas';
import { app, cameraEntity } from './engine';
import { player, placePlayer } from './player';
import { resetSkiTracks } from './effects/skiTracks';
import { snapCamera } from './camera';
import { skilifts } from './world/skiliftLines';
import { clearKeys } from './input';
import { activeMap } from './world/maps';
import type { Difficulty } from './world/maps';
import { surfaceHeight, pisteTracks, RUN_START_Z, RUN_END_Z, LIFT_BOTTOM, LIFT_TOP } from './world/heightfield';
import type { PisteTrack } from './world/heightfield';
import { HAS_LIFT, linePoint, supports } from './world/liftLine';

// --------------------------------------------------
// PISTE MAP (press M)
//
// Like the trail map at a real ski resort: the game camera flies high
// above the valley and looks up at the whole mountain. On top of that
// 3D view a flat drawing (a 2D canvas) paints every piste in its colour,
// the chairlift, the piste names and a "you are here" marker.
// Click a piste to go there. The game is paused while the map is open.
// --------------------------------------------------

const COLORS: Record<Difficulty, string> = { green: '#2aa84a', blue: '#2f6fe8', red: '#e0352a', black: '#151515', park: '#f28a1e', route: '#f2b21e', sled: '#8a3fb0' };
const LEVEL_NAMES: Record<Difficulty, string> = { green: 'BEGINNER', blue: 'EASY', red: 'INTERMEDIATE', black: 'DIFFICULT', park: 'SNOWPARK', route: 'SKI ROUTE', sled: 'SLED RUN' };

const VIEW_PITCH = 28;      // degrees the map camera looks down
const VIEW_YAW = -55;       // degrees: looking at the mountain from the side, so long runs cross the screen diagonally
const VIEW_FOV = 40;
const SAMPLE_STEP = 8;      // metres between the points of a drawn piste
const WIDTH_BOOST = 1.4;    // pistes drawn a bit wider than they are, as on real trail maps

let open = false;
let time = 0;
let savedFog = 0;
let overlay: HTMLDivElement;
let canvas: HTMLCanvasElement;
let ctx: CanvasRenderingContext2D;

export function isPisteMapOpen(): boolean {
    return open;
}

// Key presses the map has used (so ESC closes the map without also
// opening the pause menu, whichever of the two hears it first)
const usedKeys = new WeakSet<KeyboardEvent>();
export function isKeyForPisteMap(event: KeyboardEvent): boolean {
    return open || usedKeys.has(event) || otherMapOpen();
}

// A real resort has its own map (resort/resortMap.ts): it tells the
// pause menu about itself through these two
let otherMapOpen = () => false;
export function shareMapKeys(isOpen: () => boolean) {
    otherMapOpen = isOpen;
}
export function claimMapKey(event: KeyboardEvent) {
    usedKeys.add(event);
}

export function initPisteMap(canOpen: () => boolean) {
    overlay = document.createElement('div');
    overlay.className = 'piste-map';
    overlay.innerHTML = `
        <canvas></canvas>
        <div class="piste-map-panel">
            <div class="piste-map-title">${activeMap.name.toUpperCase()}</div>
            <div class="piste-map-subtitle">PISTE MAP</div>
            <div class="piste-map-legend">
                ${legendRows()}
                ${HAS_LIFT ? '<div><span class="legend-lift"></span>CHAIRLIFT</div>' : ''}
                ${skilifts.length ? '<div><span class="legend-lift legend-tbar"></span>T-BAR</div>' : ''}
                <div><span class="legend-you"></span>YOU ARE HERE</div>
            </div>
            <div class="piste-map-close">CLICK A PISTE TO GO THERE<br>M &nbsp;OR&nbsp; ESC &nbsp;TO CLOSE</div>
        </div>
    `;
    document.querySelector('#hud')!.appendChild(overlay);
    canvas = overlay.querySelector('canvas')!;
    ctx = canvas.getContext('2d')!;

    // Point at a piste to see its name, click to go there
    canvas.addEventListener('pointermove', event => {
        hovered = pisteUnder(event.clientX, event.clientY);
        canvas.style.cursor = hovered ? 'pointer' : 'default';
    });
    canvas.addEventListener('click', event => {
        const hit = pisteUnder(event.clientX, event.clientY);
        if (hit) teleport(hit.track, hit.z);
    });

    window.addEventListener('keydown', event => {
        const key = event.key.toLowerCase();
        if (key === 'escape' && open) {
            usedKeys.add(event);
            setOpen(false);
        } else if (key === 'm' && !event.repeat && (open || canOpen())) {
            setOpen(!open);
        }
    });
}

function legendRows(): string {
    const used = new Set(pisteTracks.map(track => track.difficulty));
    return (['blue', 'red', 'black', 'park'] as Difficulty[])
        .filter(level => used.has(level))
        .map(level => `<div><span class="legend-piste" style="background:${COLORS[level]}"></span>${LEVEL_NAMES[level]}</div>`)
        .join('');
}

function setOpen(value: boolean) {
    open = value;
    overlay.classList.toggle('open', open);
    document.body.classList.toggle('piste-map-open', open);
    // Forget held keys, so the skier doesn't carry on turning afterwards
    clearKeys();

    // Thinner haze while looking at the map, so the far end is clear
    if (open) {
        savedFog = app.scene.fog.density;
        app.scene.fog.density = Math.min(savedFog, 0.00006);
        placeCamera();
    } else {
        app.scene.fog.density = savedFog;
    }
}

// ---------- THE MAP CAMERA ----------

// The points the whole map has to show: the edges of every piste and the lift
function mapPoints(): pc.Vec3[] {
    const points: pc.Vec3[] = [];
    for (const track of pisteTracks) {
        for (let z = Math.max(track.from, RUN_START_Z); z <= Math.min(track.to, RUN_END_Z); z += 40) {
            for (const side of [-1, 1]) {
                const x = track.centerX(z) + side * (track.halfWidth(z) + 25);
                points.push(new pc.Vec3(x, surfaceHeight(x, z), z));
            }
        }
    }
    for (const station of [LIFT_BOTTOM, LIFT_TOP]) {
        if (station) points.push(new pc.Vec3(station.x, surfaceHeight(station.x, station.z) + 15, station.z));
    }
    return points;
}

// High above the bottom of the valley, looking up the mountain, as far
// back as needed for everything to fit on the screen
function placeCamera() {
    const points = mapPoints();
    const centre = new pc.Vec3();
    for (const p of points) centre.add(p);
    centre.mulScalar(1 / points.length);

    const camera = cameraEntity.camera!;
    camera.fov = VIEW_FOV;
    // (the screen size in CSS pixels, the units worldToScreen gives)
    const width = app.graphicsDevice.clientRect.width;
    const height = app.graphicsDevice.clientRect.height;
    const pitch = VIEW_PITCH * Math.PI / 180;
    // Looking up the mountain (towards -z), turned to the side and tilted down
    const yaw = VIEW_YAW * Math.PI / 180;
    const back = new pc.Vec3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));

    const fits = (distance: number) => {
        cameraEntity.setPosition(centre.x + back.x * distance, centre.y + back.y * distance, centre.z + back.z * distance);
        cameraEntity.lookAt(centre);
        updateProjection(width, height);
        for (const p of points) {
            const [x, y, depth] = projectPoint(p.x, p.y, p.z);
            if (depth <= 0) return false;
            // (room on the left for the legend panel)
            if (x < width * 0.26 || x > width * 0.97 || y < height * 0.06 || y > height * 0.95) return false;
        }
        return true;
    };

    // Find the closest distance where everything fits (halving the search range)
    let near = 100, far = 20000;
    for (let i = 0; i < 24; i++) {
        const middle = (near + far) / 2;
        if (fits(middle)) far = middle; else near = middle;
    }
    fits(far);
}

// ---------- DRAWING ----------

// From a point in the world to a point on the screen. (Done by hand:
// the camera's own worldToScreen only notices a move after a render.)
const eye = new pc.Vec3(), right = new pc.Vec3(), up = new pc.Vec3(), forward = new pc.Vec3();
let screenWidth = 1, screenHeight = 1, focal = 1;

function updateProjection(width: number, height: number) {
    eye.copy(cameraEntity.getPosition());
    right.copy(cameraEntity.right);
    up.copy(cameraEntity.up);
    forward.copy(cameraEntity.forward);
    screenWidth = width;
    screenHeight = height;
    // (the camera's fov is the vertical angle)
    focal = (height / 2) / Math.tan(cameraEntity.camera!.fov * Math.PI / 360);
}

function projectPoint(x: number, y: number, z: number): [number, number, number] {
    const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
    const depth = dx * forward.x + dy * forward.y + dz * forward.z;
    const across = dx * right.x + dy * right.y + dz * right.z;
    const upward = dx * up.x + dy * up.y + dz * up.z;
    return [screenWidth / 2 + across / depth * focal, screenHeight / 2 - upward / depth * focal, depth];
}

function project(x: number, y: number, z: number): [number, number] {
    const [sx, sy] = projectPoint(x, y, z);
    return [sx, sy];
}

// Where each piste is drawn: only the part that isn't inside the main run
function visibleStretch(track: PisteTrack): [number, number] {
    let start = Math.max(track.from, RUN_START_Z);
    let end = Math.min(track.to, RUN_END_Z);
    if (!track.main) {
        while (start < end && track.apart(start) < 0.08) start += 2;
        while (end > start && track.apart(end) < 0.08) end -= 2;
    }
    return [start, end];
}

// The pistes as drawn this frame (screen points), for clicking on them
interface DrawnPiste { track: PisteTrack; outline: [number, number][]; middle: { z: number; x: number; y: number }[] }
let drawn: DrawnPiste[] = [];
let hovered: { track: PisteTrack; z: number } | null = null;

function drawPiste(track: PisteTrack) {
    const [start, end] = visibleStretch(track);
    const left: [number, number][] = [];
    const right: [number, number][] = [];
    const middle: { z: number; x: number; y: number }[] = [];
    for (let z = start; ; z = Math.min(end, z + SAMPLE_STEP)) {
        const centre = track.centerX(z), halfWidth = track.halfWidth(z) * WIDTH_BOOST;
        left.push(project(centre + halfWidth, surfaceHeight(centre + halfWidth, z) + 1, z));
        right.push(project(centre - halfWidth, surfaceHeight(centre - halfWidth, z) + 1, z));
        const [mx, my] = project(centre, surfaceHeight(centre, z) + 1, z);
        middle.push({ z, x: mx, y: my });
        if (z >= end) break;
    }
    if (left.length < 2) return;
    drawn.push({ track, outline: [...left, ...[...right].reverse()], middle });

    const color = COLORS[track.difficulty];
    const highlighted = hovered?.track === track;
    ctx.beginPath();
    left.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    ctx.globalAlpha = highlighted ? 0.9 : 0.6;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (highlighted) {
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
    }

    // Edges
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    for (const edge of [left, right]) {
        ctx.beginPath();
        edge.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
    }

    // Middle line, the way trail maps draw the run
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 7]);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    for (let z = start, i = 0; z <= end; z += SAMPLE_STEP, i++) {
        const centre = track.centerX(z);
        const [x, y] = project(centre, surfaceHeight(centre, z) + 1, z);
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
}

function drawLabel(track: PisteTrack) {
    const [start, end] = visibleStretch(track);
    // Side pistes: in their middle. The main run: near the top, where it's alone.
    const z = track.main ? start + (end - start) * 0.3 : (start + end) / 2;
    const centre = track.centerX(z);
    const [x, y] = project(centre, surfaceHeight(centre, z) + 2, z);

    const text = track.name.toUpperCase();
    ctx.font = 'bold 13px Arial, Helvetica, sans-serif';
    const width = ctx.measureText(text).width + 34;
    const left = x - width / 2, top = y - 13;

    // Fade out if the "you are here" marker is right on top of it
    const [px, py] = project(player.x, player.y + 2, player.z);
    const near = Math.abs(px - x) < width / 2 + 40 && Math.abs(py - y) < 30;
    ctx.globalAlpha = near ? 0.3 : 1;

    ctx.fillStyle = 'rgba(12, 18, 26, 0.82)';
    roundedRect(left, top, width, 26, 13);
    ctx.fill();
    ctx.fillStyle = COLORS[track.difficulty];
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(left + 14, y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, left + 26, y + 1);
    ctx.globalAlpha = 1;
}

function drawLift() {
    if (!HAS_LIFT || !LIFT_BOTTOM || !LIFT_TOP) return;
    // The cable, through the top of every tower
    const points = supports.map(support => {
        const p = linePoint(support.distance);
        return project(p.x, support.ground + support.ropeHeight + 6, p.z);
    });
    ctx.strokeStyle = '#1b1b1b';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.fillStyle = '#1b1b1b';
    for (const [x, y] of points) ctx.fillRect(x - 2, y - 2, 4, 4);

    // Stations
    for (const station of [LIFT_BOTTOM, LIFT_TOP]) {
        const [x, y] = project(station.x, surfaceHeight(station.x, station.z) + 6, station.z);
        ctx.fillStyle = '#f5bd35';
        ctx.strokeStyle = '#1b1b1b';
        ctx.lineWidth = 2;
        ctx.fillRect(x - 6, y - 6, 12, 12);
        ctx.strokeRect(x - 6, y - 6, 12, 12);
    }
}

function drawSkilifts() {
    for (const lift of skilifts) {
        const [bx, by] = project(lift.bottom.x, surfaceHeight(lift.bottom.x, lift.bottom.z) + 5, lift.bottom.z);
        const [tx, ty] = project(lift.top.x, surfaceHeight(lift.top.x, lift.top.z) + 5, lift.top.z);
        ctx.strokeStyle = '#1b1b1b';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const [x, y] of [[bx, by], [tx, ty]]) {
            ctx.fillStyle = '#f5bd35';
            ctx.fillRect(x - 4, y - 4, 8, 8);
            ctx.strokeRect(x - 4, y - 4, 8, 8);
        }
    }
}

// Which piste is under a point on the screen, and where along it
function pisteUnder(x: number, y: number): { track: PisteTrack; z: number } | null {
    // (the last one drawn is on top)
    for (let i = drawn.length - 1; i >= 0; i--) {
        const piste = drawn[i];
        if (!insidePolygon(x, y, piste.outline)) continue;
        let best = piste.middle[0], bestDistance = Infinity;
        for (const point of piste.middle) {
            const distance = Math.hypot(point.x - x, point.y - y);
            if (distance < bestDistance) { bestDistance = distance; best = point; }
        }
        return { track: piste.track, z: best.z };
    }
    return null;
}

function insidePolygon(x: number, y: number, polygon: [number, number][]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

// Go to a piste: stand in its middle, facing down it, and close the map
function teleport(track: PisteTrack, z: number) {
    const x = track.centerX(z);
    const ahead = track.centerX(z + 5) - x;
    placePlayer(x, z, Math.atan2(ahead, 5) * 180 / Math.PI);
    resetSkiTracks();
    snapCamera();
    setOpen(false);
}

function drawPlayer() {
    const [x, y] = project(player.x, player.y + 2, player.z);
    const pulse = (time * 0.9) % 1;

    // Expanding ring
    ctx.strokeStyle = `rgba(245, 189, 53, ${1 - pulse})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 8 + pulse * 22, 0, Math.PI * 2);
    ctx.stroke();

    // The dot
    ctx.fillStyle = '#f5bd35';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // "YOU" tag
    ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(12, 18, 26, 0.82)';
    roundedRect(x + 14, y - 11, 42, 22, 11);
    ctx.fill();
    ctx.fillStyle = '#f5bd35';
    ctx.fillText('YOU', x + 23, y + 1);
}

// "CLICK TO GO HERE" beside the piste the mouse is on
function drawHoverTag() {
    if (!hovered) return;
    const z = hovered.z, x = hovered.track.centerX(z);
    const [sx, sy] = project(x, surfaceHeight(x, z) + 1, z);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#1b1b1b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    const text = `CLICK: SKI ${hovered.track.name.toUpperCase()} FROM HERE`;
    ctx.font = 'bold 12px Arial, Helvetica, sans-serif';
    const width = ctx.measureText(text).width + 20;
    ctx.fillStyle = 'rgba(12, 18, 26, 0.88)';
    roundedRect(sx + 12, sy - 30, width, 22, 11);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, sx + 22, sy - 18);
}

function roundedRect(x: number, y: number, width: number, height: number, radius: number) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
}

// Called every frame while the map is open (the game itself is paused)
export function updatePisteMap(dt: number) {
    time += dt;
    // Keep the camera on the map view (the window may have been resized)
    if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        placeCamera();
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // The main run first, so the side pistes are drawn over it where they meet
    drawn = [];
    for (const track of pisteTracks) drawPiste(track);
    drawLift();
    drawSkilifts();
    for (const track of pisteTracks) drawLabel(track);
    drawPlayer();
    drawHoverTag();
}
