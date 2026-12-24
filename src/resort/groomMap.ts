import * as pc from 'playcanvas';
import { app } from '../engine';
import { pisteWear, registerGroomedHere } from '../snowConditions';

// --------------------------------------------------
// WHERE THE SNOWCATS HAVE BEEN TONIGHT
// Every pass a snowcat makes (up or down its piste, one lane wide) is
// remembered until the morning. Round the camera those lanes are drawn
// into a small map (1 m a pixel): the ground shader shows fresh corduroy
// there, while the rest of the piste still looks skied off
// (terrainMaterial.ts), and the snow skis like fresh corduroy there too
// (snowConditions.ts). At 6:30 every piste counts as groomed again
// (the snowcats you never saw did the rest) and it all starts over.
// --------------------------------------------------

const SIZE = 1024;                 // pixels across (1 m each)
const RECENTRE = 220;              // metres the camera moves before the map follows it
const REDRAW = 0.8;                // seconds between redraws while a snowcat works nearby
const TILLER = 5.0;                // metres: the width the tiller combs

interface Pass { points: number[]; minX: number; maxX: number; minZ: number; maxZ: number }

export class GroomMap {
    private readonly passes: Pass[] = [];
    private readonly current = new Map<number, Pass>();
    private readonly canvas: HTMLCanvasElement;
    private readonly context: CanvasRenderingContext2D;
    private readonly texture: pc.Texture;
    private readonly data = new Uint8Array(SIZE * SIZE);
    private minX = 0;
    private minZ = 0;
    private placed = false;
    private dirty = false;
    private sinceDraw = 0;

    constructor() {
        this.canvas = document.createElement('canvas');
        this.canvas.width = this.canvas.height = SIZE;
        this.context = this.canvas.getContext('2d', { willReadFrequently: true })!;
        this.texture = new pc.Texture(app.graphicsDevice, {
            name: 'Groomed lanes', width: SIZE, height: SIZE, format: pc.PIXELFORMAT_R8, mipmaps: false,
            minFilter: pc.FILTER_LINEAR, magFilter: pc.FILTER_LINEAR,
            addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE
        });
        this.upload();
        registerGroomedHere((x, z) => this.groomedAt(x, z));
    }

    // A snowcat's tiller is here (`turned`: it has just turned round onto a new lane)
    record(cat: number, x: number, z: number, turned: boolean) {
        let pass = this.current.get(cat);
        if (!pass || turned) {
            pass = { points: [x, z], minX: x, maxX: x, minZ: z, maxZ: z };
            this.current.set(cat, pass);
            this.passes.push(pass);
            return;
        }
        const p = pass.points, n = p.length;
        if (Math.hypot(x - p[n - 2], z - p[n - 1]) < 2) return;
        // (a jump: it came out somewhere else, so a new pass)
        if (Math.hypot(x - p[n - 2], z - p[n - 1]) > 30) { this.current.delete(cat); this.record(cat, x, z, true); return; }
        p.push(x, z);
        pass.minX = Math.min(pass.minX, x); pass.maxX = Math.max(pass.maxX, x);
        pass.minZ = Math.min(pass.minZ, z); pass.maxZ = Math.max(pass.maxZ, z);
        if (this.covers(x, z)) this.dirty = true;
    }

    // A new morning: every piste is groomed, nothing to remember
    clear() {
        this.passes.length = 0;
        this.current.clear();
        this.dirty = true;
    }

    update(dt: number, camera: pc.Vec3) {
        this.sinceDraw += dt;
        const half = SIZE / 2;
        if (!this.placed || Math.abs(camera.x - (this.minX + half)) > RECENTRE || Math.abs(camera.z - (this.minZ + half)) > RECENTRE) {
            this.minX = Math.round(camera.x) - half;
            this.minZ = Math.round(camera.z) - half;
            this.placed = true;
            this.draw();
        } else if (this.dirty && this.sinceDraw > REDRAW) {
            this.draw();
        }
        const scope = app.graphicsDevice.scope;
        scope.resolve('groomMap').setValue(this.texture);
        scope.resolve('groomArea').setValue([this.minX, this.minZ, 1 / SIZE, 1 / SIZE]);
        scope.resolve('pisteWear').setValue(pisteWear());
    }

    // 0..1: how freshly groomed tonight it is here (only round the camera)
    groomedAt(x: number, z: number): number {
        const px = Math.floor(x - this.minX), pz = Math.floor(z - this.minZ);
        if (px < 0 || pz < 0 || px >= SIZE || pz >= SIZE) return 0;
        return this.data[pz * SIZE + px] / 255;
    }

    private covers(x: number, z: number): boolean {
        return x > this.minX - 10 && z > this.minZ - 10 && x < this.minX + SIZE + 10 && z < this.minZ + SIZE + 10;
    }

    private draw() {
        this.dirty = false;
        this.sinceDraw = 0;
        const c = this.context;
        c.fillStyle = '#000';
        c.fillRect(0, 0, SIZE, SIZE);
        c.strokeStyle = '#fff';
        c.lineWidth = TILLER;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.beginPath();
        const x0 = this.minX, z0 = this.minZ;
        for (const pass of this.passes) {
            if (pass.maxX < x0 - 10 || pass.minX > x0 + SIZE + 10 || pass.maxZ < z0 - 10 || pass.minZ > z0 + SIZE + 10) continue;
            const p = pass.points;
            c.moveTo(p[0] - x0, p[1] - z0);
            for (let i = 2; i < p.length; i += 2) c.lineTo(p[i] - x0, p[i + 1] - z0);
            if (p.length === 2) c.lineTo(p[0] - x0 + 0.01, p[1] - z0);
        }
        c.stroke();
        const rgba = c.getImageData(0, 0, SIZE, SIZE).data;
        for (let i = 0, j = 0; i < this.data.length; i++, j += 4) this.data[i] = rgba[j];
        this.upload();
    }

    // (row 0 is the map's north edge: v = 0 in the shader, as the canvas draws it)
    private upload() {
        const pixels = this.texture.lock() as Uint8Array;
        pixels.set(this.data);
        this.texture.unlock();
    }
}
