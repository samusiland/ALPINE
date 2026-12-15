import * as pc from 'playcanvas';
import { app } from '../engine';
import { player } from '../player';
import { showTrick } from '../hud';
import { MeshBuilder, type RGB } from '../meshBuilder';
import { vertexColorMaterial } from '../materials';
import { addObstacle } from '../world/obstacles';
import { hasInternational } from '../liftPass';
import { borderLine, inItaly } from './border.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// CROSSING THE BORDER
// Where a piste crosses the Swiss–Italian border (at Testa Grigia and
// on the Plateau Rosa) a border sign stands beside it, showing the
// country you're skiing into: ITALIA with the Italian flag to skiers
// coming from Zermatt, SCHWEIZ · SUISSE · SVIZZERA to those coming back. Skiing across, you're welcomed to the country.
// --------------------------------------------------

const SIGNS_APART = 250;            // metres between two border signs
const BESIDE = 16;                  // metres from the piste's middle line
const SETTLE = 1.5;                 // seconds on the new side before the welcome

const STEEL: RGB = [150, 154, 158];

export class ResortBorder {
    private italy: boolean;
    private announced: boolean;
    private since = 0;

    constructor(ground: ResortGround) {
        this.italy = this.announced = inItaly(player.x, player.z);
        const line = borderLine();
        if (line.length < 2) return;

        // where the pistes cross it
        const crossings: { x: number; z: number; dirX: number; dirZ: number }[] = [];
        for (const piste of ground.resort.pistes) {
            if (piste.area) continue;
            const p = piste.points;
            for (let i = 1; i < p.length; i++) {
                const hit = crossing(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1], line);
                if (!hit) continue;
                if (crossings.some(c => Math.hypot(c.x - hit[0], c.z - hit[1]) < SIGNS_APART)) continue;
                const dx = p[i][0] - p[i - 1][0], dz = p[i][1] - p[i - 1][1], d = Math.hypot(dx, dz) || 1;
                crossings.push({ x: hit[0], z: hit[1], dirX: dx / d, dirZ: dz / d });
            }
        }

        const swiss = flagFace('switzerland'), italian = flagFace('italy');
        const posts = new MeshBuilder();
        for (const c of crossings) {
            // beside the piste, the panel across the way you ski (one face
            // to each country)
            const x = c.x - c.dirZ * BESIDE, z = c.z + c.dirX * BESIDE;
            const y = ground.drawnHeight(x, z);
            const yaw = Math.atan2(c.dirX, c.dirZ) * 180 / Math.PI;
            // (each face shows the country you're about to ski into: coming
            // from Switzerland you read ITALIA)
            const toItaly = inItaly(x + c.dirX * 30, z + c.dirZ * 30) ? 1 : -1;
            const sideX = Math.cos(yaw * Math.PI / 180), sideZ = -Math.sin(yaw * Math.PI / 180);
            for (const s of [-0.85, 0.85]) {
                posts.addBeam([x + sideX * s, y - 0.3, z + sideZ * s], [x + sideX * s, y + 2.6, z + sideZ * s], 0.045, STEEL, 6);
            }
            panel(italian, x - c.dirX * 0.03 * toItaly, y + 2.05, z - c.dirZ * 0.03 * toItaly, toItaly > 0 ? yaw + 180 : yaw);
            panel(swiss, x + c.dirX * 0.03 * toItaly, y + 2.05, z + c.dirZ * 0.03 * toItaly, toItaly > 0 ? yaw : yaw + 180);
            addObstacle(x, z, 1.1, 'THE BORDER SIGN');
        }
        if (crossings.length) {
            const entity = new pc.Entity('Border sign posts');
            entity.addComponent('render', { meshInstances: [new pc.MeshInstance(posts.toMesh(app.graphicsDevice), vertexColorMaterial)] });
            app.root.addChild(entity);
        }
        console.log(`ALPINE: the Swiss–Italian border, ${crossings.length} border signs on the pistes`);
    }

    // Every frame: a welcome when you've crossed
    update(dt: number) {
        const italy = inItaly(player.x, player.z);
        if (italy !== this.italy) { this.italy = italy; this.since = 0; }
        this.since += dt;
        if (this.italy === this.announced || this.since < SETTLE) return;
        this.announced = this.italy;
        if (this.italy) {
            showTrick(hasInternational() ? 'BENVENUTI IN ITALIA · BREUIL-CERVINIA'
                : 'BENVENUTI IN ITALIA · THE ITALIAN LIFTS NEED THE INTERNATIONAL PASS', 4);
        } else {
            showTrick('WILLKOMMEN IN DER SCHWEIZ · ZERMATT', 4);
        }
    }
}

// Where a piste's piece a-b crosses the border (null: it doesn't)
function crossing(ax: number, az: number, bx: number, bz: number, line: readonly [number, number][]): [number, number] | null {
    for (let i = 1; i < line.length; i++) {
        const [cx, cz] = line[i - 1], [dx, dz] = line[i];
        const den = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / den;
        const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return [ax + (bx - ax) * t, az + (bz - az) * t];
    }
    return null;
}

// One face of the sign: the flag and the country's name, on white
function flagFace(country: 'switzerland' | 'italy'): pc.StandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f4f4f2';
    ctx.fillRect(0, 0, 512, 192);
    ctx.strokeStyle = '#1a1a1a';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 504, 184);
    // the flag
    if (country === 'switzerland') {
        ctx.fillStyle = '#d52b1e';
        ctx.fillRect(28, 36, 120, 120);
        ctx.fillStyle = '#fff';
        ctx.fillRect(28 + 50, 36 + 24, 20, 72);
        ctx.fillRect(28 + 24, 36 + 50, 72, 20);
    } else {
        const colours = ['#009246', '#fff', '#ce2b37'];
        colours.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(28 + i * 50, 46, 50, 100); });
        ctx.strokeStyle = '#999';
        ctx.lineWidth = 2;
        ctx.strokeRect(28, 46, 150, 100);
    }
    ctx.fillStyle = '#1a1a1a';
    ctx.textBaseline = 'middle';
    if (country === 'switzerland') {
        ctx.font = 'bold 34px Helvetica, Arial, sans-serif';
        ctx.fillText('SCHWEIZ', 176, 58);
        ctx.fillText('SUISSE', 176, 98);
        ctx.fillText('SVIZZERA', 176, 138);
    } else {
        ctx.font = 'bold 64px Helvetica, Arial, sans-serif';
        ctx.fillText('ITALIA', 206, 98);
    }
    const texture = new pc.Texture(app.graphicsDevice, { width: 512, height: 192, mipmaps: true, minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, anisotropy: 8 });
    texture.setSource(canvas);
    const material = new pc.StandardMaterial();
    material.diffuseMap = texture;
    material.emissiveMap = texture;
    material.emissive = new pc.Color(0.3, 0.3, 0.3);
    material.update();
    return material;
}

// A face standing up at a point, facing `yaw` (degrees)
function panel(material: pc.StandardMaterial, x: number, y: number, z: number, yaw: number) {
    const face = new pc.Entity('Border sign');
    face.addComponent('render', { type: 'plane', castShadows: false });
    face.render!.meshInstances[0].material = material;
    face.setPosition(x, y, z);
    face.setEulerAngles(90, yaw, 0);
    face.setLocalScale(2.0, 1, 0.75);
    app.root.addChild(face);
}
