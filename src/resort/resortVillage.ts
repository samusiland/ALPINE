import * as pc from 'playcanvas';
import { app } from '../engine';
import { addObstacle } from '../world/obstacles';
import { applyMountainLight } from './terrainMaterial.ts';
import type { MacroMaps } from './macroMaps.ts';
import type { ResortGround } from './resortGround.ts';
import type { Building, Point } from './types.ts';

// --------------------------------------------------
// THE VILLAGE
// Every building on the map (Zermatt has thousands) gets walls that
// follow its real outline and a snowy pitched roof:
//   - walls: a stone ground floor, then dark larch-wood (the typical
//     Valais chalet) or, for the big hotels, cream plaster; windows on
//     every floor from one small painted picture that repeats
//   - roof: laid over the building's best-fitting rectangle, ridge
//     along the long side, with overhanging eaves, covered in snow
// The map rarely says how tall a building is, so it's guessed from the
// size of its footprint. Buildings are grouped into 400 m squares
// (so the ones out of view are skipped) and you can't ski through them.
// --------------------------------------------------

const CELL = 400;               // metres per group of buildings
const STOREY = 2.9;             // metres per floor
const BAY = 3;                  // metres of wall per window (the picture's size)
const OVERHANG = 0.8;           // eaves past the walls
const ROOF_PITCH = Math.tan(24 * Math.PI / 180);

const STONE: RGB = [0.3, 0.29, 0.28];
const LARCH: RGB = [0.3, 0.18, 0.11];
const OLD_LARCH: RGB = [0.24, 0.16, 0.11];
const PLASTER: RGB = [0.56, 0.52, 0.45];
const SNOW: RGB = [1, 1, 1];
const EAVES: RGB = [0.16, 0.11, 0.08];

type RGB = [number, number, number];

class VillageMesh {
    positions: number[] = [];
    normals: number[] = [];
    uvs: number[] = [];
    colors: number[] = [];
    indices: number[] = [];

    private vertex(x: number, y: number, z: number, n: pc.Vec3, u: number, v: number, c: RGB) {
        this.positions.push(x, y, z);
        this.normals.push(n.x, n.y, n.z);
        this.uvs.push(u, v);
        this.colors.push(c[0] * 255, c[1] * 255, c[2] * 255, 255);
        return this.positions.length / 3 - 1;
    }

    // A flat four-cornered face (corners in order); UVs per corner
    quad(corners: number[][], uv: number[][], color: RGB) {
        const [a, b, c] = corners.map(p => new pc.Vec3(p[0], p[1], p[2]));
        const n = new pc.Vec3().cross(new pc.Vec3().sub2(b, a), new pc.Vec3().sub2(c, a)).normalize();
        const first = corners.map((p, i) => this.vertex(p[0], p[1], p[2], n, uv[i][0], uv[i][1], color))[0];
        this.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }

    triangle(corners: number[][], color: RGB) {
        const [a, b, c] = corners.map(p => new pc.Vec3(p[0], p[1], p[2]));
        const n = new pc.Vec3().cross(new pc.Vec3().sub2(b, a), new pc.Vec3().sub2(c, a)).normalize();
        const first = corners.map(p => this.vertex(p[0], p[1], p[2], n, 0.06, 0.06, color))[0];
        this.indices.push(first, first + 1, first + 2);
    }

    toMesh(): pc.Mesh {
        const mesh = new pc.Mesh(app.graphicsDevice);
        mesh.setPositions(this.positions);
        mesh.setNormals(this.normals);
        mesh.setUvs(0, this.uvs);
        mesh.setColors32(this.colors);
        mesh.setIndices(this.indices);
        mesh.update();
        return mesh;
    }
}

export function createVillage(ground: ResortGround, macro: MacroMaps, keepClear?: (x: number, z: number) => boolean) {
    const material = new pc.StandardMaterial();
    material.useMetalness = true;
    material.metalness = 0;
    material.gloss = 0.25;
    material.diffuseMap = createWallTexture();
    material.diffuseVertexColor = true;
    applyMountainLight(material, macro);

    const cells = new Map<string, VillageMesh>();
    const root = new pc.Entity('Village');
    app.root.addChild(root);

    let count = 0, cleared = 0;
    for (const building of ground.resort.buildings) {
        const centre = centroid(building.outline);
        // a lift station's own hall (the lifts build their own stations)
        if (keepClear && (keepClear(centre[0], centre[1]) || building.outline.some(([x, z]) => keepClear(x, z)))) {
            cleared++;
            continue;
        }
        const key = `${Math.floor(centre[0] / CELL)},${Math.floor(centre[1] / CELL)}`;
        let mesh = cells.get(key);
        if (!mesh) cells.set(key, mesh = new VillageMesh());
        if (addBuilding(mesh, building, ground)) count++;
    }

    for (const mesh of cells.values()) {
        if (!mesh.indices.length) continue;
        const entity = new pc.Entity('Village square');
        entity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(mesh.toMesh(), material)],
            castShadows: true,
            receiveShadows: true
        });
        root.addChild(entity);
    }
    console.log(`ALPINE: ${count} buildings (${cleared} left out at lift stations)`);
}

function addBuilding(mesh: VillageMesh, building: Building, ground: ResortGround): boolean {
    let outline = building.outline.slice();
    // (the outline as a loop without repeating the first point)
    const [fx, fz] = outline[0], [lx, lz] = outline[outline.length - 1];
    if (fx === lx && fz === lz) outline.pop();
    if (outline.length < 3) return false;
    const area = signedArea(outline);
    if (Math.abs(area) < 12 || building.kind === 'roof') return false;      // sheds' roofs, canopies
    // walls face outwards (with z pointing south, a positive area means
    // the outline runs the way that would turn them inwards)
    if (area > 0) outline = outline.reverse();

    // the ground along the walls: from its lowest to its highest point
    let low = Infinity, high = -Infinity;
    for (const [x, z] of outline) {
        const h = ground.landHeight(x, z);
        low = Math.min(low, h);
        high = Math.max(high, h);
    }
    const size = Math.abs(area);
    const storeys = building.levels ||
        (size < 40 ? 1.3 : size < 140 ? 3 : size < 400 ? 4 : 5);
    const floorY = low - 0.5;
    const wallTop = high + storeys * STOREY;
    const stoneTop = high + Math.min(STOREY, storeys * STOREY * 0.5);

    // what it's built of
    const hotel = building.kind === 'hotel' || building.kind === 'apartments' || size > 420;
    const barn = building.kind === 'cowshed' || building.kind === 'barn' || building.kind === 'hut' || size < 40;
    const upper = hotel ? PLASTER : barn ? OLD_LARCH : LARCH;

    // walls, split where the stone base ends
    let along = 0;
    for (let i = 0; i < outline.length; i++) {
        const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
        const length = Math.hypot(bx - ax, bz - az);
        const u0 = along / BAY, u1 = (along + length) / BAY;
        along += length;
        const wall = (y0: number, y1: number, color: RGB) => mesh.quad(
            [[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]],
            [[u0, (y0 - high) / BAY], [u1, (y0 - high) / BAY], [u1, (y1 - high) / BAY], [u0, (y1 - high) / BAY]],
            color);
        wall(floorY, stoneTop, STONE);
        wall(stoneTop, wallTop, upper);
    }

    // the roof over the best-fitting rectangle
    const box = bestRectangle(outline);
    const pitch = size > 900 ? ROOF_PITCH * 0.5 : ROOF_PITCH;
    const halfL = box.halfLength + OVERHANG, halfW = box.halfWidth + OVERHANG;
    const ridge = wallTop + box.halfWidth * pitch;
    const eave = wallTop - OVERHANG * pitch;
    const at = (l: number, w: number, y: number) => [
        box.cx + box.ux * l + box.vx * w, y, box.cz + box.uz * l + box.vz * w
    ];
    const plain = [[0.06, 0.06], [0.06, 0.06], [0.06, 0.06], [0.06, 0.06]];
    for (const side of [1, -1]) {
        // the snowy slope and, under it, the dark wooden eaves
        const top = [at(-halfL, 0, ridge), at(halfL, 0, ridge)];
        const edge = [at(halfL, halfW * side, eave), at(-halfL, halfW * side, eave)];
        const slope = side > 0 ? [edge[1], edge[0], top[1], top[0]] : [edge[0], edge[1], top[0], top[1]];
        mesh.quad(slope, plain, SNOW);
        mesh.quad(slope.slice().reverse(), plain, EAVES);
        // the snow's thickness along the eaves
        const lip = edge.map(p => [p[0], p[1] - 0.3, p[2]]);
        mesh.quad(side > 0 ? [lip[1], lip[0], edge[0], edge[1]] : [lip[0], lip[1], edge[1], edge[0]], plain, SNOW);
    }
    // gable ends: triangles of wall closing the roof
    for (const end of [1, -1]) {
        const l = box.halfLength * end;
        const corners = [at(l, -box.halfWidth, wallTop), at(l, box.halfWidth, wallTop), at(l, 0, ridge)];
        mesh.triangle(end > 0 ? corners : [corners[1], corners[0], corners[2]], upper);
    }

    // you can't ski through it: circles along its length
    const count = Math.max(1, Math.round(box.halfLength / Math.max(1, box.halfWidth)));
    for (let k = 0; k < count; k++) {
        const l = count === 1 ? 0 : -box.halfLength + box.halfWidth + (k / (count - 1)) * (2 * box.halfLength - 2 * box.halfWidth);
        addObstacle(box.cx + box.ux * l, box.cz + box.uz * l, box.halfWidth + 0.3, 'house');
    }
    return true;
}

// ---------- SHAPES ----------

function signedArea(points: Point[]): number {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
        const [ax, az] = points[i], [bx, bz] = points[(i + 1) % points.length];
        sum += ax * bz - bx * az;
    }
    return sum / 2;
}

function centroid(points: Point[]): Point {
    let x = 0, z = 0;
    for (const p of points) { x += p[0]; z += p[1]; }
    return [x / points.length, z / points.length];
}

// The smallest rectangle around the outline, lined up with one of its
// walls: its centre, long axis (u), short axis (v) and half-sizes
function bestRectangle(points: Point[]) {
    let best = { area: Infinity, cx: 0, cz: 0, ux: 1, uz: 0, vx: 0, vz: 1, halfLength: 0, halfWidth: 0 };
    for (let i = 0; i < points.length; i++) {
        const [ax, az] = points[i], [bx, bz] = points[(i + 1) % points.length];
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 0.5) continue;
        const ux = (bx - ax) / length, uz = (bz - az) / length;
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
        for (const [x, z] of points) {
            const u = x * ux + z * uz, v = -x * uz + z * ux;
            minU = Math.min(minU, u); maxU = Math.max(maxU, u);
            minV = Math.min(minV, v); maxV = Math.max(maxV, v);
        }
        const area = (maxU - minU) * (maxV - minV);
        if (area < best.area) {
            const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
            let halfLength = (maxU - minU) / 2, halfWidth = (maxV - minV) / 2;
            let axis = { ux, uz, vx: -uz, vz: ux };
            // the ridge runs along the long side
            if (halfWidth > halfLength) {
                [halfLength, halfWidth] = [halfWidth, halfLength];
                axis = { ux: -uz, uz: ux, vx: -ux, vz: -uz };
            }
            best = {
                area,
                cx: cu * ux - cv * uz, cz: cu * uz + cv * ux,
                ...axis, halfLength, halfWidth
            };
        }
    }
    return best;
}

// ---------- THE WALL PICTURE ----------
// One 3 m x 3 m piece of wall with one window. Light grey, so the
// vertex colour can make it stone, larch wood or plaster.

function createWallTexture(): pc.Texture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const px = size / BAY;          // pixels per metre

    ctx.fillStyle = 'rgb(225, 225, 225)';
    ctx.fillRect(0, 0, size, size);
    // boards / stones: faint lines
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
    ctx.lineWidth = 2;
    for (let y = 0; y < size; y += px * 0.22) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(size, y);
        ctx.stroke();
    }
    // the window: frame, glass reflecting the sky, a bar across
    const x0 = px * 0.95, x1 = px * 2.05, y0 = px * 0.75, y1 = px * 2.15;
    ctx.fillStyle = 'rgb(250, 250, 248)';
    ctx.fillRect(x0 - 6, y0 - 6, x1 - x0 + 12, y1 - y0 + 12);
    const glass = ctx.createLinearGradient(0, y0, 0, y1);
    glass.addColorStop(0, 'rgb(70, 88, 110)');
    glass.addColorStop(1, 'rgb(28, 34, 44)');
    ctx.fillStyle = glass;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.fillStyle = 'rgb(250, 250, 248)';
    ctx.fillRect((x0 + x1) / 2 - 3, y0, 6, y1 - y0);
    ctx.fillRect(x0, (y0 + y1) / 2 - 3, x1 - x0, 6);
    // shutters either side
    ctx.fillStyle = 'rgb(120, 118, 112)';
    ctx.fillRect(x0 - 6 - px * 0.5, y0 - 6, px * 0.45, y1 - y0 + 12);
    ctx.fillRect(x1 + 6 + px * 0.05, y0 - 6, px * 0.45, y1 - y0 + 12);
    // the snowy roof uses a plain corner of the picture
    ctx.fillStyle = 'rgb(240, 240, 240)';
    ctx.fillRect(0, size - 30, 30, 30);
    ctx.fillRect(0, 0, 30, 30);

    const texture = new pc.Texture(app.graphicsDevice, {
        name: 'Village wall', width: size, height: size, format: pc.PIXELFORMAT_RGBA8, mipmaps: true,
        addressU: pc.ADDRESS_REPEAT, addressV: pc.ADDRESS_REPEAT,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR, anisotropy: 8
    });
    texture.setSource(canvas);
    return texture;
}
