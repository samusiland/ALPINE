import { player } from '../player';
import type { ResortMap } from './resortMap.ts';

// --------------------------------------------------
// THE MINI MAP (bottom right)
//
// A small round piece of the piste map around you, turned so the way
// you are skiing is always up, with you as the arrow in the middle.
// The mountains of the ski area are painted ONCE, when the game loads,
// into a picture of their own; every frame the bit around you is copied
// from it, turned and scaled, and the pistes and lifts are drawn on top
// fresh (by the big map's own code, so they match it and stay sharp).
// It shows more of the mountain the faster you go.
// --------------------------------------------------

const SIZE = 190;                   // on screen, CSS pixels
const NEAR = 320;                   // metres from the middle to the edge, standing still...
const FAR = 650;                    // ...and at full speed
const MAX_PIXELS = 8_000_000;       // how big the picture of the mountains can be

export class MiniMap {
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D;
    private readonly north: HTMLDivElement;
    private readonly map: ResortMap;
    private readonly mountains: { image: HTMLCanvasElement; minX: number; minZ: number; scale: number };
    private turn = 0;               // the map's rotation (radians), smoothed
    private reach = NEAR;           // metres shown from the middle to the edge, smoothed
    private sinceDrawn = 0;         // (redrawn 30 times a second: smooth enough, half the work)

    constructor(map: ResortMap) {
        this.map = map;
        const started = performance.now();
        this.mountains = map.renderMountains(MAX_PIXELS);
        const { image, scale } = this.mountains;
        console.log(`ALPINE: mini map ${image.width}×${image.height} px (${(1 / scale).toFixed(1)} m per pixel) in ${Math.round(performance.now() - started)} ms`);

        const box = document.createElement('div');
        box.className = 'mini-map';
        box.innerHTML = `<canvas></canvas><div class="mini-map-north">N</div>`;
        document.querySelector('#hud')!.appendChild(box);
        // (a click opens the big piste map)
        box.addEventListener('click', () => map.openMap());
        this.canvas = box.querySelector('canvas')!;
        this.north = box.querySelector('.mini-map-north')!;
        // sharp on high-resolution (Retina) screens
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        this.canvas.width = this.canvas.height = Math.round(SIZE * ratio);
        this.ctx = this.canvas.getContext('2d')!;
    }

    update(dt: number) {
        this.sinceDrawn += dt;
        if (this.sinceDrawn < 1 / 30) return;
        dt = this.sinceDrawn;
        this.sinceDrawn = 0;
        const ctx = this.ctx, size = this.canvas.width;
        const { image, minX, minZ, scale } = this.mountains;

        // turn the map so your heading points up. On the map x is east
        // (right) and z is south (down); heading 0 = south.
        const h = player.heading * Math.PI / 180;
        const facing = Math.atan2(Math.cos(h), Math.sin(h));   // your direction on the map
        const target = -Math.PI / 2 - facing;
        let change = target - this.turn;
        change = Math.atan2(Math.sin(change), Math.cos(change));      // the short way round
        this.turn += change * Math.min(1, dt * 5);
        // see further at speed
        const wanted = NEAR + (FAR - NEAR) * Math.min(1, Math.abs(player.speed) / 25);
        this.reach += (wanted - this.reach) * Math.min(1, dt * 1.5);

        const zoom = (size / 2) / (this.reach * scale);    // screen pixels per picture pixel
        ctx.save();
        ctx.clearRect(0, 0, size, size);
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = '#26323f';
        ctx.fillRect(0, 0, size, size);
        ctx.translate(size / 2, size / 2);
        ctx.rotate(this.turn);
        ctx.save();
        ctx.scale(zoom, zoom);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(image, -(player.x - minX) * scale, -(player.z - minZ) * scale);
        ctx.restore();
        // the pistes and lifts, sharp (the big map draws around the
        // canvas's middle, so the turn is about the middle too)
        ctx.translate(-size / 2, -size / 2);
        this.map.drawLinesAround(this.canvas, player.x, player.z, (size / 2) / this.reach);
        ctx.restore();

        // you: an arrow in the middle, pointing up (the way you ski)
        const u = size / SIZE;
        ctx.save();
        ctx.translate(size / 2, size / 2);
        ctx.scale(u, u);
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(7, 7);
        ctx.lineTo(0, 3.5);
        ctx.lineTo(-7, 7);
        ctx.closePath();
        ctx.fillStyle = '#f5bd35';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.restore();

        // the N on the rim, where north is
        const r = SIZE / 2 - 11;
        const northAngle = this.turn - Math.PI / 2;   // north is "up" on the unturned map
        this.north.style.transform = `translate(${Math.cos(northAngle) * r}px, ${Math.sin(northAngle) * r}px)`;
    }
}
