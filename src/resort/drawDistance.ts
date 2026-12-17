import * as pc from 'playcanvas';
import { app, cameraEntity } from '../engine';

// Big groups of meshes built once for the whole map (the village's
// buildings, its streets) are only drawn while they're close enough to
// see: a group as big as the village from far off, a lone hut or a
// short footpath only within a couple of kilometres. Drawing all ~1500
// of them at once, most only a few pixels, was what made the game slow.
// And only the nearby ones cast shadows (the sun's shadows only reach
// ~400 m from the camera anyway).

const SEEN_FROM = 2000;         // metres: every group is drawn this close...
const SEEN_PER_METRE = 15;      // ...and this much further for each metre of its size (radius)
const SHADOWS_WITHIN = 600;     // metres: groups that cast shadows only do it this close
const CHECK_EVERY = 0.3;        // seconds

interface Group { entity: pc.Entity; x: number; z: number; radius: number; shadows: boolean; }
const groups: Group[] = [];
let check = 0;

export function drawOnlyWhenSeen(entity: pc.Entity) {
    const render = entity.render;
    if (!render || !render.meshInstances.length) return;
    const box = render.meshInstances[0].aabb;
    if (groups.length === 0) app.on('update', update);
    groups.push({
        entity, x: box.center.x, z: box.center.z,
        radius: Math.hypot(box.halfExtents.x, box.halfExtents.z),
        shadows: render.castShadows
    });
    check = 0;
}

function update(dt: number) {
    check -= dt;
    if (check > 0) return;
    check = CHECK_EVERY;
    const eye = cameraEntity.getPosition();
    for (const g of groups) {
        const away = Math.max(0, Math.hypot(g.x - eye.x, g.z - eye.z) - g.radius);
        const show = away < SEEN_FROM + SEEN_PER_METRE * g.radius;
        // (only switched when it changes: switching is slow)
        if (g.entity.enabled !== show) g.entity.enabled = show;
        const shadows = g.shadows && away < SHADOWS_WITHIN;
        if (show && g.entity.render!.castShadows !== shadows) g.entity.render!.castShadows = shadows;
    }
}
