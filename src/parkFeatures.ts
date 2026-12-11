import * as pc from 'playcanvas';
import { app } from './engine';
import { MeshBuilder, type RGB, type Vec3Tuple } from './meshBuilder';
import { liftMaterial } from './materials';
import {
    parkFeatures, featureX, featureTop, jumpRamps, lipLines, surfaceHeight
} from './world/heightfield';
import type { PlacedFeature } from './world/heightfield';

// --------------------------------------------------
// SNOWPARK FEATURES
// The 3D models of the rails and boxes, plus the painted lines and
// marker poles that make the kickers easy to spot from up the hill.
// (The physics for sliding them lives in player.ts.)
// --------------------------------------------------

const RAIL_STEEL: RGB = [140, 146, 156];
const POST_DARK: RGB = [44, 46, 52];
const BOX_TOP: RGB = [226, 228, 232];          // slippery white plastic
const BOX_SIDES: RGB[] = [[230, 96, 22], [28, 92, 205], [24, 150, 90]];
const LIP_PAINT: RGB = [36, 84, 200];          // the blue dye parks spray on lips
const MARKER_ORANGE: RGB = [240, 110, 20];

const BURY = 0.35;          // how far legs and box sides go into the snow
const SAMPLE_STEP = 1;      // metres between points along a feature

export function createParkFeatures() {
    const b = new MeshBuilder();

    parkFeatures.forEach((feature, i) => {
        if (feature.kind === 'rail') addRail(b, feature);
        else addBox(b, feature, BOX_SIDES[i % BOX_SIDES.length]);
    });

    for (const ramp of jumpRamps) {
        if (ramp.entryOnly) continue;
        addLipLine(b, ramp.centerX, ramp.x, ramp.lip, ramp.width - 2);
        addMarker(b, ramp.centerX, ramp.x - ramp.width - 0.6, ramp.lip);
        addMarker(b, ramp.centerX, ramp.x + ramp.width + 0.6, ramp.lip);
    }

    // Take-off edges without a kicker (the Mega Jump)
    for (const line of lipLines) {
        addLipLine(b, line.centerX, 0, line.lip, line.halfWidth);
        for (const side of [-1, 1]) addMarker(b, line.centerX, side * (line.halfWidth + 2.5), line.lip);
    }

    if (b.vertexCount === 0) return;   // maps without a park

    const entity = new pc.Entity('Snowpark Features');
    entity.addComponent('render', {
        meshInstances: [new pc.MeshInstance(b.toMesh(app.graphicsDevice), liftMaterial)],
        castShadows: true
    });
    app.root.addChild(entity);
}

// Points along a feature, every metre from start to end
function samplesAlong(feature: PlacedFeature): number[] {
    const count = Math.max(2, Math.ceil(feature.length / SAMPLE_STEP) + 1);
    const result: number[] = [];
    for (let i = 0; i < count; i++) result.push(feature.z + (feature.length * i) / (count - 1));
    return result;
}

// A round steel rail on dark legs
function addRail(b: MeshBuilder, feature: PlacedFeature) {
    const radius = 0.05;
    const zs = samplesAlong(feature);
    const path: Vec3Tuple[] = zs.map(z => [featureX(feature, z), featureTop(feature, z) - radius, z]);

    b.addTube(path, radius, 12, RAIL_STEEL);

    // Rounded end caps so the tube isn't open
    for (const end of [path[0], path[path.length - 1]]) {
        b.addEllipsoid(end, [radius, radius, radius], { sides: 12, stacks: 6, color: RAIL_STEEL });
    }

    // Legs about every 3 m, standing in the snow
    const legCount = Math.max(2, Math.round(feature.length / 3) + 1);
    for (let i = 0; i < legCount; i++) {
        const z = feature.z + 0.4 + ((feature.length - 0.8) * i) / (legCount - 1);
        const x = featureX(feature, z);
        const top = featureTop(feature, z) - radius;
        const snow = surfaceHeight(x, Math.max(z, feature.z + 0.01));
        b.addBeam([x, top, z], [x, snow - BURY, z], 0.035, POST_DARK);
        // A little saddle where the leg holds the rail
        b.addRoundedBox([x, top - 0.06, z], [0.1, 0.05, 0.14], 0.3, POST_DARK);
    }
}

// A box: flat white top, coloured sides, follows the slope
function addBox(b: MeshBuilder, feature: PlacedFeature, sideColor: RGB) {
    const zs = samplesAlong(feature);
    const half = feature.width / 2;
    const bevel = 0.03;

    // Cross-section, going round: top-left edge ... back to start
    const profile = (top: number, bottom: number): [number, number][] => [
        [-half, top - bevel],
        [-half + bevel, top],
        [half - bevel, top],
        [half, top - bevel],
        [half, bottom],
        [-half, bottom]
    ];
    const sides = 6;

    // Rows: a point at each end closes the box (like the tip of a sausage)
    const rows: { z: number; x: number; top: number; bottom: number; cap: boolean }[] = [];
    const rowAt = (z: number, cap: boolean) => {
        const x = featureX(feature, z);
        const top = featureTop(feature, z);
        const snow = surfaceHeight(x, Math.max(z, feature.z + 0.01));
        rows.push({ z, x, top, bottom: snow - BURY, cap });
    };
    rowAt(zs[0], true);
    zs.forEach(z => rowAt(z, false));
    rowAt(zs[zs.length - 1], true);

    b.addSurface(rows.length - 1, sides, (r, c) => {
        const row = rows[r];
        if (row.cap) return [row.x, (row.top + row.bottom) / 2, row.z];
        const [dx, y] = profile(row.top, row.bottom)[c % sides];
        return [row.x + dx, y, row.z];
    }, {
        wrap: true,
        color: (_r, c) => {
            const k = c % sides;
            return k === 1 || k === 2 ? BOX_TOP : sideColor;
        }
    });

    // Dark steel edges (coping) along both top corners
    for (const side of [-1, 1]) {
        const path: Vec3Tuple[] = zs.map(z => [featureX(feature, z) + side * (half - 0.01), featureTop(feature, z) - 0.015, z]);
        b.addTube(path, 0.02, 6, POST_DARK);
    }
}

// A painted line across the lip of a kicker. It is a very thin slab
// (top just above the snow, bottom just below) so it has a clear inside
// and its top always faces up.
function addLipLine(b: MeshBuilder, centerX: (z: number) => number, offsetX: number, lip: number, halfWidth: number) {
    const depth = 0.6;
    const rows = 3;
    const across = Math.max(2, Math.ceil(halfWidth * 2));   // points across the top
    const columns = 2 * (across + 1);                        // top row out, bottom row back

    b.addSurface(rows, columns, (r, c) => {
        const z = lip - depth + (depth * r) / rows;
        const k = c % columns;
        const onTop = k <= across;
        const i = onTop ? k : columns - 1 - k;
        const x = centerX(z) + offsetX - halfWidth + (2 * halfWidth * i) / across;
        return [x, surfaceHeight(x, z) + (onTop ? 0.04 : -0.05), z];
    }, { wrap: true, color: () => LIP_PAINT });
}

// An orange marker pole beside a kicker lip
function addMarker(b: MeshBuilder, centerX: (z: number) => number, offsetX: number, z: number) {
    const x = centerX(z) + offsetX;
    const y = surfaceHeight(x, z);
    b.addBeam([x, y - 0.3, z], [x, y + 1.6, z], 0.03, MARKER_ORANGE);
    b.addRoundedBox([x, y + 1.45, z], [0.06, 0.25, 0.4], 0.2, MARKER_ORANGE);
}
