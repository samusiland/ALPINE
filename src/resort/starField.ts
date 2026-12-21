import * as pc from 'playcanvas';
import { app } from '../engine';
import { starDirection, clockTotal } from '../dayClock';
import { canvasTexture } from '../liftTextures';

// --------------------------------------------------
// THE STARS
// At 2,700 m on a clear night, far from any city, the sky is full of
// them: a few brilliant ones, thousands faint, and the Milky Way across
// it, a glowing band split by its dark lane of dust. The bright ones
// the real stars (Orion, Sirius, the Plough, the pole star...). Each a sharp
// point with its own colour (hot blue-white to cool orange), the band
// where it really is (galactic coordinates), the whole sky turning
// slowly round the pole star above Zermatt (dayClock.ts starDirection,
// as for the moon). Hidden by the mountains, faded by cloud and dusk.
// --------------------------------------------------

const RADIUS = 12000;               // m: drawn this far away (behind the moon, inside the far clip)
const STARS = 4200;
const BAND_STARS = 2600;            // more faint ones, crowded along the Milky Way
const BAND_GLOW = 2200;             // soft blobs that add up to the Milky Way's glow
const DEG = Math.PI / 180;

// Galactic to equatorial (J2000): the transposed rotation from equatorial to galactic
const G: number[][] = [
    [-0.0548755604, -0.8734370902, -0.4838350155],
    [0.4941094279, -0.44482963, 0.7469822445],
    [-0.867666149, -0.1980763734, 0.4559837762]
];

// The real bright stars (J2000): right ascension (hours), declination
// (degrees), magnitude (smaller is brighter), colour (b blue-white, w
// white, y yellow, o orange, r red). Fainter than these, the stars are
// scattered (too many to tell apart by eye)
type Bright = [number, number, number, string];
const h = (hours: number, minutes: number) => hours + minutes / 60;
const d = (degrees: number, minutes: number) => degrees + Math.sign(degrees || 1) * minutes / 60;
const BRIGHT: Bright[] = [
    // Orion
    [h(5, 55.2), d(7, 24), 0.5, 'r'], [h(5, 14.5), d(-8, 12), 0.13, 'b'], [h(5, 25.1), d(6, 21), 1.64, 'b'], [h(5, 32.0), -0.3, 2.23, 'b'],
    [h(5, 36.2), -1.2, 1.69, 'b'], [h(5, 40.8), -1.95, 1.77, 'b'], [h(5, 47.8), d(-9, 40), 2.06, 'b'], [h(5, 35.1), d(9, 56), 3.4, 'b'],
    // Canis Major, Canis Minor
    [h(6, 45.1), d(-16, 43), -1.46, 'w'], [h(6, 22.7), d(-17, 57), 1.98, 'b'], [h(7, 8.4), d(-26, 24), 1.83, 'y'], [h(6, 58.6), d(-28, 58), 1.5, 'b'],
    [h(7, 24.1), d(-29, 18), 2.45, 'b'], [h(7, 39.3), d(5, 13), 0.34, 'w'], [h(7, 27.2), d(8, 17), 2.9, 'b'],
    // Gemini
    [h(7, 34.6), d(31, 53), 1.58, 'w'], [h(7, 45.3), d(28, 2), 1.14, 'o'], [h(6, 37.7), d(16, 24), 1.9, 'w'], [h(6, 43.9), d(25, 8), 3.0, 'y'],
    [h(6, 23.0), d(22, 31), 2.9, 'r'], [h(7, 20.1), d(21, 59), 3.5, 'w'], [h(6, 14.9), d(22, 30), 3.3, 'r'],
    // Taurus, the Hyades and the Pleiades
    [h(4, 35.9), d(16, 31), 0.85, 'o'], [h(5, 26.3), d(28, 36), 1.65, 'b'], [h(5, 37.6), d(21, 9), 3.0, 'b'], [h(4, 28.6), d(19, 11), 3.5, 'o'],
    [h(4, 28.7), d(15, 52), 3.4, 'w'], [h(4, 19.8), d(15, 38), 3.65, 'o'], [h(4, 22.9), d(17, 33), 3.8, 'o'],
    [h(3, 47.5), d(24, 6), 2.87, 'b'], [h(3, 49.2), d(24, 3), 3.6, 'b'], [h(3, 44.9), d(24, 7), 3.7, 'b'], [h(3, 45.8), d(24, 22), 3.9, 'b'],
    [h(3, 46.3), d(23, 57), 4.1, 'b'], [h(3, 45.2), d(24, 28), 4.3, 'b'],
    // Auriga
    [h(5, 16.7), d(46, 0), 0.08, 'y'], [h(5, 59.5), d(44, 57), 1.9, 'w'], [h(5, 59.7), d(37, 13), 2.6, 'w'], [h(4, 57.0), d(33, 10), 2.7, 'o'],
    [h(5, 2.0), d(43, 49), 3.0, 'y'], [h(5, 2.5), d(41, 4), 3.75, 'o'],
    // Perseus, Cassiopeia, Andromeda, Pegasus, Aries, Triangulum, Cetus
    [h(3, 24.3), d(49, 52), 1.8, 'y'], [h(3, 8.2), d(40, 57), 2.1, 'b'], [h(3, 54.1), d(31, 53), 2.85, 'b'], [h(3, 57.9), d(40, 1), 2.9, 'b'],
    [h(3, 42.9), d(47, 47), 3.0, 'b'], [h(3, 4.8), d(53, 30), 2.9, 'y'],
    [h(0, 40.5), d(56, 32), 2.24, 'o'], [h(0, 9.2), d(59, 9), 2.28, 'w'], [h(0, 56.7), d(60, 43), 2.15, 'b'], [h(1, 25.8), d(60, 14), 2.7, 'w'], [h(1, 54.4), d(63, 40), 3.35, 'b'],
    [h(0, 8.4), d(29, 5), 2.06, 'b'], [h(1, 9.7), d(35, 37), 2.05, 'r'], [h(2, 3.9), d(42, 20), 2.1, 'o'], [h(0, 39.3), d(30, 52), 3.3, 'o'],
    [h(23, 4.8), d(15, 12), 2.5, 'w'], [h(23, 3.8), d(28, 5), 2.4, 'r'], [h(0, 13.2), d(15, 11), 2.8, 'b'], [h(21, 44.2), d(9, 53), 2.4, 'o'],
    [h(2, 7.2), d(23, 28), 2.0, 'o'], [h(1, 54.6), d(20, 48), 2.65, 'w'], [h(2, 9.5), d(34, 59), 3.0, 'w'],
    [h(3, 2.3), d(4, 5), 2.5, 'r'], [h(0, 43.6), d(-17, 59), 2.0, 'o'],
    // Lepus, Eridanus, Columba
    [h(5, 32.7), d(-17, 49), 2.6, 'w'], [h(5, 28.3), d(-20, 46), 2.8, 'y'], [h(5, 7.9), d(-5, 5), 2.8, 'w'], [h(5, 39.6), d(-34, 4), 2.6, 'b'],
    // the Plough (Ursa Major), the Little Bear and the pole star
    [h(11, 3.7), d(61, 45), 1.8, 'o'], [h(11, 1.8), d(56, 23), 2.35, 'w'], [h(11, 53.8), d(53, 42), 2.4, 'w'], [h(12, 15.4), d(57, 2), 3.3, 'w'],
    [h(12, 54.0), d(55, 58), 1.77, 'w'], [h(13, 23.9), d(54, 56), 2.2, 'w'], [h(13, 47.5), d(49, 19), 1.86, 'b'],
    [h(8, 59.2), d(48, 2), 3.1, 'w'], [h(10, 22.3), d(41, 30), 3.05, 'o'], [h(11, 9.7), d(44, 30), 3.0, 'o'], [h(8, 30.3), d(60, 43), 3.35, 'y'],
    [h(2, 31.8), d(89, 16), 1.98, 'y'], [h(14, 50.7), d(74, 9), 2.08, 'o'], [h(15, 20.7), d(71, 50), 3.0, 'w'], [h(17, 32.2), d(86, 35), 4.3, 'w'],
    [h(16, 46.0), d(82, 2), 4.2, 'y'], [h(15, 44.1), d(77, 48), 4.3, 'w'], [h(16, 17.5), d(75, 45), 4.95, 'w'],
    // Draco, Cepheus
    [h(17, 56.6), d(51, 29), 2.2, 'o'], [h(17, 30.4), d(52, 18), 2.8, 'y'], [h(14, 4.4), d(64, 23), 3.65, 'w'], [h(16, 24.0), d(61, 31), 2.7, 'y'],
    [h(21, 18.6), d(62, 35), 2.5, 'w'], [h(21, 28.7), d(70, 34), 3.2, 'b'], [h(23, 39.4), d(77, 38), 3.2, 'o'],
    // the summer triangle: Lyra, Cygnus, Aquila
    [h(18, 36.9), d(38, 47), 0.03, 'w'], [h(18, 50.1), d(33, 22), 3.5, 'b'], [h(18, 59.0), d(32, 41), 3.25, 'b'],
    [h(20, 41.4), d(45, 17), 1.25, 'w'], [h(20, 22.2), d(40, 15), 2.2, 'y'], [h(20, 46.2), d(33, 58), 2.5, 'o'], [h(19, 45.0), d(45, 8), 2.9, 'w'],
    [h(19, 30.7), d(27, 58), 3.1, 'o'],
    [h(19, 50.8), d(8, 52), 0.77, 'w'], [h(19, 46.3), d(10, 37), 2.7, 'o'], [h(19, 55.3), d(6, 24), 3.7, 'y'],
    // Leo, Hydra, Virgo, Corvus
    [h(10, 8.4), d(11, 58), 1.35, 'b'], [h(11, 49.1), d(14, 34), 2.1, 'w'], [h(10, 20.0), d(19, 50), 2.0, 'o'], [h(11, 14.1), d(20, 31), 2.55, 'w'],
    [h(9, 45.9), d(23, 46), 3.0, 'y'], [h(11, 14.2), d(15, 26), 3.3, 'w'], [h(10, 16.7), d(23, 25), 3.4, 'w'], [h(9, 52.8), d(26, 0), 3.9, 'o'],
    [h(10, 7.3), d(16, 46), 3.5, 'w'],
    [h(9, 27.6), d(-8, 40), 2.0, 'o'], [h(13, 25.2), d(-11, 10), 0.97, 'b'], [h(12, 15.8), d(-17, 33), 2.6, 'b'],
    // Boötes, Corona Borealis, Hercules, Serpens, Ophiuchus, Libra, Scorpius, Sagittarius
    [h(14, 15.7), d(19, 11), -0.05, 'o'], [h(14, 45.0), d(27, 4), 2.35, 'o'], [h(13, 54.7), d(18, 24), 2.7, 'y'], [h(14, 32.1), d(38, 18), 3.0, 'w'],
    [h(15, 2.0), d(40, 23), 3.5, 'y'], [h(15, 34.7), d(26, 43), 2.2, 'w'], [h(16, 30.2), d(21, 29), 2.8, 'y'], [h(16, 41.3), d(31, 36), 2.8, 'y'],
    [h(15, 44.3), d(6, 25), 2.65, 'o'], [h(17, 34.9), d(12, 34), 2.1, 'w'], [h(15, 17.0), d(-9, 23), 2.6, 'b'], [h(14, 50.9), d(-16, 3), 2.75, 'w'],
    [h(16, 29.4), d(-26, 26), 1.0, 'r'], [h(17, 33.6), d(-37, 6), 1.6, 'b'], [h(18, 24.2), d(-34, 23), 1.85, 'b'], [h(18, 55.3), d(-26, 18), 2.05, 'b'],
    // Canes Venatici, Aquarius, Capricornus, Piscis Austrinus
    [h(12, 56.0), d(38, 19), 2.9, 'b'], [h(21, 31.6), d(-5, 34), 2.9, 'y'], [h(22, 5.8), -0.3, 2.95, 'y'], [h(21, 47.0), d(-16, 8), 2.85, 'w'],
    [h(22, 57.6), d(-29, 37), 1.16, 'w']
];
const TINT: Record<string, [number, number, number]> = {
    b: [0.78, 0.86, 1.0], w: [0.95, 0.97, 1.0], y: [1.0, 0.95, 0.82], o: [1.0, 0.84, 0.64], r: [1.0, 0.7, 0.52]
};

// A point of the sky by right ascension (hours) and declination (degrees), in the mesh's frame
function fromEquatorial(ra: number, dec: number): [number, number, number] {
    const a = ra * 15 * DEG, de = dec * DEG;
    return [Math.cos(de) * Math.cos(a), Math.sin(de), -Math.cos(de) * Math.sin(a)];
}

// (a repeatable random number)
let seed = 20261221;
function random(): number {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
}
function gauss(): number {
    return Math.sqrt(-2 * Math.log(random() + 1e-9)) * Math.cos(2 * Math.PI * random());
}

// Galactic longitude/latitude (degrees) to the mesh's sky frame: x towards
// right ascension 0, y the celestial pole, z AWAY from right ascension 90°
// (so turning it into the sky is a rotation, not a mirror)
function fromGalactic(l: number, b: number): [number, number, number] {
    const gx = Math.cos(b * DEG) * Math.cos(l * DEG), gy = Math.cos(b * DEG) * Math.sin(l * DEG), gz = Math.sin(b * DEG);
    const ex = G[0][0] * gx + G[1][0] * gy + G[2][0] * gz;
    const ey = G[0][1] * gx + G[1][1] * gy + G[2][1] * gz;
    const ez = G[0][2] * gx + G[1][2] * gy + G[2][2] * gz;
    return [ex, ez, -ey];
}

// A star's colour by its temperature: mostly white, some blue-white, some yellow and orange
function starColour(): [number, number, number] {
    const t = random();
    if (t < 0.12) return [0.78, 0.86, 1.0];
    if (t < 0.55) return [0.95, 0.97, 1.0];
    if (t < 0.8) return [1.0, 0.96, 0.86];
    if (t < 0.94) return [1.0, 0.86, 0.68];
    return [1.0, 0.74, 0.56];
}

function dotTexture(soft: boolean): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    // (a sharp core, and the little glow the eye sees round it; black
    // is nothing, added to the sky)
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 64, 64);
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    const stops: [number, number][] = soft
        ? [[0, 255], [0.3, 150], [0.6, 40], [1, 0]]                          // (a haze)
        : [[0, 255], [0.15, 235], [0.25, 120], [0.4, 25], [0.7, 4], [1, 0]];   // (a point, a little halo)
    for (const [at, v] of stops) g.addColorStop(at, `rgb(${v},${v},${v})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return canvasTexture(canvas, soft ? 'Star glow' : 'Star', true);
}

interface Sheet { positions: number[]; colors: number[]; uvs: number[]; indices: number[] }
function sheet(): Sheet {
    return { positions: [], colors: [], uvs: [], indices: [] };
}

function toMesh(s: Sheet): pc.Mesh {
    const mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(new Float32Array(s.positions));
    mesh.setUvs(0, new Float32Array(s.uvs));
    mesh.setColors32(new Uint8Array(s.colors));
    mesh.setIndices(new Uint32Array(s.indices));
    mesh.update();
    // (no bounds to cull by: it's always round you)
    mesh.aabb = new pc.BoundingBox(new pc.Vec3(), new pc.Vec3(RADIUS * 2, RADIUS * 2, RADIUS * 2));
    return mesh;
}

// Light added to the sky (unlit, no fog; hidden behind the mountains)
function glowing(texture: pc.Texture): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.useLighting = false;
    m.useFog = false;
    m.useSkybox = false;
    m.diffuse = new pc.Color(0, 0, 0);
    m.emissive = new pc.Color(1, 1, 1);
    m.emissiveMap = texture;
    m.emissiveVertexColor = true;
    m.blendType = pc.BLEND_ADDITIVE;
    m.depthWrite = false;
    m.cull = pc.CULLFACE_NONE;
    m.update();
    return m;
}

export class StarField {
    private readonly entity: pc.Entity;
    private readonly material: pc.StandardMaterial;
    private readonly glowMaterial: pc.StandardMaterial;
    private readonly basis = new pc.Mat4();
    private readonly rotation = new pc.Quat();
    private shown = 0;
    private turnedAt = -1;

    constructor() {
        // the sharp stars, and the Milky Way's soft glow (two pictures)
        const stars = sheet(), glow = sheet();
        // one small square facing the middle, per star
        const quad = (to: Sheet, d: [number, number, number], size: number, r: number, g: number, b: number) => {
            const { positions, colors, uvs, indices } = to;
            const [x, y, z] = d;
            // (two directions across it)
            let ax = -z, ay = 0, az = x;
            if (ax * ax + az * az < 1e-6) { ax = 1; az = 0; }
            const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
            const bx = y * az - z * ay, by = z * ax - x * az, bz = x * ay - y * ax;
            const s = size * DEG * RADIUS;
            const base = positions.length / 3;
            for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
                positions.push(x * RADIUS + (ax * u + bx * v) * s, y * RADIUS + (ay * u + by * v) * s, z * RADIUS + (az * u + bz * v) * s);
                uvs.push((u + 1) / 2, (v + 1) / 2);
                colors.push(Math.min(255, r * 255), Math.min(255, g * 255), Math.min(255, b * 255), 255);
            }
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        };
        const direction = (): [number, number, number] => {
            const y = random() * 2 - 1, a = random() * Math.PI * 2, r = Math.sqrt(1 - y * y);
            return [r * Math.cos(a), y, r * Math.sin(a)];
        };
        // A star of this magnitude: its size and brightness on the screen
        // (each magnitude 2.5 times fainter; squeezed, as the eye sees it)
        const star = (dir: [number, number, number], mag: number, tint: [number, number, number]) => {
            const light = Math.pow(2.512, -mag), seen = Math.pow(light, 0.4);
            const k = Math.min(2.4, 0.12 + 1.35 * seen);
            // (big enough to be a pixel or two at the faintest: the point is the middle of the picture)
            quad(stars, dir, 0.32 + 0.55 * seen, tint[0] * k, tint[1] * k, tint[2] * k);
        };
        for (const [ra, dec, mag, c] of BRIGHT) star(fromEquatorial(ra, dec), mag, TINT[c]);
        // the faint ones, scattered (many more for each step fainter), and
        // crowded along the Milky Way
        const faint = () => 6.3 - 2.2 * Math.pow(random(), 1.8);
        for (let i = 0; i < STARS; i++) star(direction(), faint(), starColour());
        for (let i = 0; i < BAND_STARS; i++) star(fromGalactic(random() * 360, gauss() * 5), faint(), starColour());
        // the Milky Way's glow: brightest towards the centre (Sagittarius),
        // wider there, split by the dark rift
        for (let i = 0; i < BAND_GLOW; i++) {
            const l = random() * 360;
            const toCentre = Math.cos(l * DEG) * 0.5 + 0.5;
            const b = gauss() * (3.5 + 4 * toCentre);
            const rift = (l < 60 || l > 300) && Math.abs(b - 1) < 2.2 ? 0.25 : 1;
            const k = (0.03 + 0.06 * toCentre ** 2) * rift * (0.6 + 0.8 * random());
            quad(glow, fromGalactic(l, b), 0.9 + 1.4 * random(), k * 0.92, k * 0.95, k * 1.08);
        }

        const starMaterial = this.material = glowing(dotTexture(false));
        const glowMaterial = this.glowMaterial = glowing(dotTexture(true));
        this.entity = new pc.Entity('Stars');
        this.entity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(toMesh(glow), glowMaterial), new pc.MeshInstance(toMesh(stars), starMaterial)],
            castShadows: false, receiveShadows: false
        });
        this.entity.enabled = false;
        app.root.addChild(this.entity);
    }

    // night: 0 day .. 1 full night; clear: 0 overcast .. 1 clear
    update(dt: number, night: number, clear: number, indoors: boolean, camera: pc.Vec3) {
        const target = indoors ? 0 : Math.max(0, Math.min(1, (night - 0.35) / 0.5)) * clear;
        this.shown += (target - this.shown) * Math.min(1, dt * 1.5);
        const visible = this.shown > 0.01;
        this.entity.enabled = visible;
        if (!visible) return;
        this.entity.setPosition(camera);
        // the sky turned to the time (once a game minute is plenty)
        const at = clockTotal();
        if (Math.abs(at - this.turnedAt) > 0.5) {
            this.turnedAt = at;
            const x = starDirection(0, 0, at), y = starDirection(0, 89.999, at), z = starDirection(90, 0, at).map(v => -v);
            const d = this.basis.data;
            d[0] = x[0]; d[1] = x[1]; d[2] = x[2]; d[3] = 0;
            d[4] = y[0]; d[5] = y[1]; d[6] = y[2]; d[7] = 0;
            d[8] = z[0]; d[9] = z[1]; d[10] = z[2]; d[11] = 0;
            d[12] = 0; d[13] = 0; d[14] = 0; d[15] = 1;
            this.rotation.setFromMat4(this.basis);
            this.entity.setRotation(this.rotation);
        }
        for (const m of [this.material, this.glowMaterial]) {
            m.emissiveIntensity = this.shown;
            m.update();
        }
    }
}
