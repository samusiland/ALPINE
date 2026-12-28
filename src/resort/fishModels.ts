import * as pc from 'playcanvas';
import { app } from '../engine';
import { MeshBuilder, type Vec3Tuple } from '../meshBuilder';
import { canvasTexture } from '../liftTextures';

// --------------------------------------------------
// FISH (ice fishing: what you pull up through the hole)
// The fish the Swiss fauna records have in the lakes round Zermatt:
// rainbow trout, brook trout, brown trout and the little common minnow;
// and rarer ones that Swiss mountain lakes are stocked with. One body shape (a trout's: deepest just behind the head,
// narrow at the tail, flattened side to side), each with its own
// markings painted on, as a winter fish looks:
//   RAINBOW TROUT  olive-green back, silver sides, a pink band along the
//                  middle, small black spots all over, tail too
//   BROOK TROUT    dark green back with pale wavy "worm" marks, pale
//                  yellow spots and red ones in blue rings on the sides,
//                  orange belly and fins, the fins edged white and black
//   BROWN TROUT    brown-olive back, golden sides, big black spots and
//                  red ones in pale rings, cream belly
//   MINNOW         olive-brown, a row of dark blotches, a gold line,
//                  pale belly (5-10 cm: bait size)
//   ARCTIC CHAR    blue-grey back, small pale spots, a glowing orange-red
//                  belly, the fins edged white
//   LAKE TROUT     (namaycush) dark grey-green, covered all over in pale
//                  spots, a pale belly; the big one
//   TIGER TROUT    (brown x brook trout) golden brown, all over in a
//                  pale maze of stripes
//   GOLDEN TROUT   the bred golden form of the rainbow trout: deep
//                  yellow, an orange-pink band, hardly a spot
// The model is 1 m long (scaled to the fish's length), head to +z.
// --------------------------------------------------

export type FishKind = 'rainbow' | 'brook' | 'brown' | 'minnow' | 'char' | 'lake' | 'tiger' | 'golden';

const W = 512, H = 128;

// A seeded random (the same fish looks the same every time)
function seeded(seed: number) {
    let s = seed;
    return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

// The side of the fish as a picture: across = tail (0) to head (1),
// down = back (0) to belly (1); both sides of the body get it
export function paintSkin(kind: FishKind): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d')!;
    const random = seeded(kind.length * 7919 + kind.charCodeAt(0));
    const band = (stops: [number, string][]) => {
        const grad = g.createLinearGradient(0, 0, 0, H);
        for (const [at, colour] of stops) grad.addColorStop(at, colour);
        g.fillStyle = grad;
        g.fillRect(0, 0, W, H);
    };
    const spot = (x: number, y: number, r: number, colour: string) => {
        g.fillStyle = colour;
        g.beginPath(); g.ellipse(x, y, r, r * 0.85, 0, 0, Math.PI * 2); g.fill();
    };

    if (kind === 'rainbow') {
        band([[0, '#3e4a2c'], [0.3, '#6f7a52'], [0.45, '#b9bcb2'], [0.75, '#dfe0da'], [1, '#f4f3ee']]);
        // the pink band, strongest in the middle of the body
        const pink = g.createLinearGradient(0, H * 0.36, 0, H * 0.62);
        pink.addColorStop(0, 'rgba(206,92,112,0)'); pink.addColorStop(0.5, 'rgba(206,92,112,0.75)'); pink.addColorStop(1, 'rgba(206,92,112,0)');
        g.fillStyle = pink; g.fillRect(W * 0.05, H * 0.36, W * 0.85, H * 0.26);
        for (let i = 0; i < 260; i++) {
            const x = random() * W, y = Math.pow(random(), 1.4) * H * 0.62;
            spot(x, y, 1.2 + random() * 2.2, 'rgba(20,20,18,0.85)');
        }
    } else if (kind === 'brook') {
        band([[0, '#25301c'], [0.35, '#45543a'], [0.55, '#6b6a48'], [0.72, '#d06a2e'], [0.85, '#e8894a'], [0.93, '#f2efe6'], [1, '#f6f4ec']]);
        // the pale worm marks on the back
        g.strokeStyle = 'rgba(205,196,128,0.85)'; g.lineWidth = 2.2; g.lineCap = 'round';
        for (let i = 0; i < 70; i++) {
            const x = random() * W, y = random() * H * 0.34;
            g.beginPath(); g.moveTo(x, y);
            g.bezierCurveTo(x + 6 - random() * 12, y + 5, x + 10, y - 4, x + 4 + random() * 10, y + random() * 6);
            g.stroke();
        }
        for (let i = 0; i < 90; i++) spot(random() * W, H * (0.3 + random() * 0.3), 2 + random() * 1.5, 'rgba(214,206,120,0.85)');
        for (let i = 0; i < 26; i++) {
            const x = W * (0.1 + random() * 0.75), y = H * (0.38 + random() * 0.22);
            spot(x, y, 4.2, 'rgba(110,150,210,0.9)');
            spot(x, y, 2.4, '#c8262a');
        }
    } else if (kind === 'brown') {
        band([[0, '#4c3f22'], [0.3, '#7d6a3a'], [0.5, '#b8973f'], [0.72, '#d9c07a'], [0.88, '#efe6c8'], [1, '#f5efdc']]);
        for (let i = 0; i < 120; i++) {
            const x = random() * W, y = Math.pow(random(), 1.2) * H * 0.58;
            spot(x, y, 2.5 + random() * 3, 'rgba(25,18,12,0.85)');
        }
        for (let i = 0; i < 30; i++) {
            const x = W * (0.1 + random() * 0.8), y = H * (0.42 + random() * 0.16);
            spot(x, y, 4.5, 'rgba(235,225,190,0.8)');
            spot(x, y, 2.8, '#b8322a');
        }
    } else if (kind === 'char') {
        band([[0, '#2c3a40'], [0.3, '#4f6468'], [0.5, '#8c8d80'], [0.62, '#cf7a4c'], [0.78, '#d9502a'], [0.93, '#e2683a'], [1, '#ecb08c']]);
        for (let i = 0; i < 130; i++) spot(random() * W, H * (0.16 + random() * 0.44), 1.3 + random() * 1.5, 'rgba(240,214,190,0.75)');
    } else if (kind === 'lake') {
        band([[0, '#2b332c'], [0.35, '#4d574a'], [0.6, '#7d8474'], [0.82, '#c3c4b4'], [1, '#efeee4']]);
        for (let i = 0; i < 520; i++) {
            const y = Math.pow(random(), 1.15) * H * 0.8;
            spot(random() * W, y, 1.6 + random() * 2.4, `rgba(222,220,188,${0.75 - 0.4 * y / H})`);
        }
    } else if (kind === 'tiger') {
        band([[0, '#4a3a1c'], [0.35, '#86662c'], [0.6, '#b98a3a'], [0.8, '#d9a658'], [0.93, '#eed9ac'], [1, '#f5ecd4']]);
        // the pale maze: short bent strokes, running into each other
        g.strokeStyle = 'rgba(238,214,148,0.9)'; g.lineCap = 'round'; g.lineJoin = 'round';
        for (let i = 0; i < 190; i++) {
            let x = random() * W, y = Math.pow(random(), 0.9) * H * 0.74, a = random() * Math.PI * 2;
            g.lineWidth = 2 + random() * 1.3;
            g.beginPath(); g.moveTo(x, y);
            for (let k = 0; k < 4; k++) {
                a += (random() - 0.5) * 2.4;
                x += Math.cos(a) * 7; y += Math.sin(a) * 5;
                g.lineTo(x, y);
            }
            g.stroke();
        }
    } else if (kind === 'golden') {
        band([[0, '#c98a12'], [0.3, '#e6ab24'], [0.55, '#f0c04a'], [0.8, '#f6dc92'], [1, '#fbf3d6']]);
        const pink = g.createLinearGradient(0, H * 0.36, 0, H * 0.62);
        pink.addColorStop(0, 'rgba(226,96,62,0)'); pink.addColorStop(0.5, 'rgba(226,96,62,0.6)'); pink.addColorStop(1, 'rgba(226,96,62,0)');
        g.fillStyle = pink; g.fillRect(W * 0.05, H * 0.36, W * 0.85, H * 0.26);
    } else {
        band([[0, '#3a3a22'], [0.35, '#6a6640'], [0.5, '#a89a5c'], [0.7, '#d8d2b4'], [1, '#efece0']]);
        g.fillStyle = 'rgba(205,170,80,0.6)'; g.fillRect(0, H * 0.4, W, H * 0.05);
        for (let i = 0; i < 12; i++) {
            const x = W * (0.06 + i * 0.075) + random() * 8;
            g.fillStyle = 'rgba(30,30,20,0.55)';
            g.beginPath(); g.ellipse(x, H * 0.44, 11, 9, 0, 0, Math.PI * 2); g.fill();
        }
    }
    // the mouth
    g.strokeStyle = 'rgba(30,20,20,0.6)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(W * 0.955, H * 0.56); g.lineTo(W, H * 0.52); g.stroke();
    // the gill cover's edge, darker head top, a little sheen of scales
    g.strokeStyle = 'rgba(40,30,30,0.35)'; g.lineWidth = 2;
    g.beginPath(); g.arc(W * 0.98, H * 0.5, H * 0.33, Math.PI * 0.62, Math.PI * 1.38); g.stroke();
    for (let i = 0; i < 1400; i++) {
        g.fillStyle = `rgba(255,255,255,${random() * 0.06})`;
        g.fillRect(random() * W, random() * H, 2, 1);
    }
    return canvas;
}

export const FIN_COLOURS: Record<FishKind, [number, number, number]> = {
    rainbow: [0.55, 0.52, 0.42],
    brook: [0.85, 0.4, 0.18],
    brown: [0.62, 0.5, 0.3],
    minnow: [0.6, 0.56, 0.4],
    char: [0.82, 0.36, 0.2],
    lake: [0.5, 0.48, 0.4],
    tiger: [0.78, 0.55, 0.26],
    golden: [0.93, 0.68, 0.26]
};

// The body's depth (half the height) along it: 0 the tail, 1 the snout
export function depth(t: number): number {
    if (t < 0.58) return 0.1 * (0.22 + 0.78 * Math.pow(Math.sin(Math.PI / 2 * t / 0.58), 1.3));
    return 0.1 * Math.pow(Math.cos(Math.PI / 2 * (t - 0.58) / 0.42), 0.85);   // (a pointed snout)
}

let bodyMesh: pc.Mesh | null = null;
let finMesh: pc.Mesh | null = null;
const skins = new Map<FishKind, pc.StandardMaterial>();
const fins = new Map<FishKind, pc.StandardMaterial>();
let eyeMaterial: pc.StandardMaterial | null = null;

function meshes() {
    if (bodyMesh && finMesh) return;
    const body = new MeshBuilder();
    const ROWS = 28, COLUMNS = 20;
    body.addSurface(ROWS, COLUMNS, (r, c) => {
        const t = r / ROWS, a = (c / COLUMNS) * Math.PI * 2;
        const d = Math.max(0.008, depth(t));   // (not quite to a point: a point's shading goes black)
        // (flattened side to side, a fuller belly)
        const y = Math.cos(a) * d * (Math.cos(a) < 0 ? 0.9 : 1);
        return [Math.sin(a) * d * 0.42, y, t - 0.5];
    }, { wrap: true, uv: (r, c) => [r / ROWS, 1 - (1 - Math.cos((c / COLUMNS) * Math.PI * 2)) / 2] });
    bodyMesh = body.toMesh(app.graphicsDevice);

    // the fins: flat, both sides drawn
    const fin = new MeshBuilder();
    const flat = (points: (s: number) => [Vec3Tuple, Vec3Tuple], columns = 8) =>
        fin.addSurface(1, columns, (r, c) => points(c / columns)[r], { facing: [1, 0, 0] });
    // the forked tail
    flat(s => {
        const k = s * 2 - 1;
        return [[0, k * 0.022, -0.49], [0, k * 0.12, -0.57 - 0.09 * Math.abs(k)]];   // (the middle shorter: forked)
    }, 10);
    // the dorsal fin, the little adipose fin, the anal fin
    flat(s => [[0, depth(0.46 + s * 0.16) * 0.95, -0.04 + s * 0.16], [0, depth(0.46 + s * 0.16) + 0.075 * Math.sin(Math.PI * Math.min(1, s * 1.3)), -0.08 + s * 0.16]]);
    flat(s => [[0, depth(0.22 + s * 0.05) * 0.95, -0.28 + s * 0.05], [0, depth(0.22 + s * 0.05) + 0.025 * Math.sin(Math.PI * s), -0.29 + s * 0.05]], 4);
    flat(s => [[0, -depth(0.3 + s * 0.12) * 0.88, -0.2 + s * 0.12], [0, -depth(0.3 + s * 0.12) * 0.88 - 0.05 * Math.sin(Math.PI * s), -0.23 + s * 0.12]]);
    finMesh = fin.toMesh(app.graphicsDevice);
    // (kept for the next fish: otherwise they'd be deleted with the last one drawn)
    bodyMesh.incRefCount();
    finMesh.incRefCount();

    eyeMaterial = new pc.StandardMaterial();
    eyeMaterial.diffuse.set(0.02, 0.02, 0.02);
    eyeMaterial.gloss = 0.95;
    eyeMaterial.update();
}

function skinOf(kind: FishKind): pc.StandardMaterial {
    let m = skins.get(kind);
    if (!m) {
        m = new pc.StandardMaterial();
        m.diffuseMap = canvasTexture(paintSkin(kind), `${kind} fish skin`, true);
        m.gloss = 0.75;
        m.specular.set(0.35, 0.35, 0.35);
        m.update();
        skins.set(kind, m);
    }
    return m;
}

function finOf(kind: FishKind): pc.StandardMaterial {
    let m = fins.get(kind);
    if (!m) {
        m = new pc.StandardMaterial();
        m.diffuse.set(...FIN_COLOURS[kind]);
        m.cull = pc.CULLFACE_NONE;
        m.opacity = 0.85;
        m.blendType = pc.BLEND_NORMAL;
        m.depthWrite = true;
        m.gloss = 0.4;
        m.update();
        fins.set(kind, m);
    }
    return m;
}

// A fish of this kind, `length` metres long (head to +z)
export function makeFish(kind: FishKind, length: number): pc.Entity {
    meshes();
    const fish = new pc.Entity(`${kind} fish`);
    const body = new pc.Entity('Fish body');
    body.addComponent('render', { meshInstances: [new pc.MeshInstance(bodyMesh!, skinOf(kind))], castShadows: true });
    fish.addChild(body);
    const finEntity = new pc.Entity('Fish fins');
    finEntity.addComponent('render', { meshInstances: [new pc.MeshInstance(finMesh!, finOf(kind))], castShadows: true });
    fish.addChild(finEntity);
    for (const side of [-1, 1]) {
        const eye = new pc.Entity('Fish eye');
        eye.addComponent('render', { type: 'sphere', castShadows: false });
        eye.render!.meshInstances[0].material = eyeMaterial!;
        eye.setLocalPosition(side * 0.024, 0.016, 0.39);
        eye.setLocalScale(0.017, 0.017, 0.01);
        fish.addChild(eye);
    }
    fish.setLocalScale(length, length, length);
    return fish;
}
