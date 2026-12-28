import * as pc from 'playcanvas';
import { followsLight } from './particleLight';
import { app, cameraEntity } from '../engine';

// --------------------------------------------------
// FALLING SNOW
//
// Thousands of small flakes in a box that travels with the camera.
// A flake that drifts out of one side of the box comes back in on the
// other side, so it always snows around you without simulating snow
// over the whole mountain.
//
// All flakes are one mesh (one draw call). Each flake is a small square
// that always faces the camera. It is stretched along the way it moves
// past the camera, like snow caught on a real camera: soft dots when
// standing still, streaks when skiing fast or in a storm.
// --------------------------------------------------

const MAX_FLAKES = 9000;
const BOX_HALF = 22;                // metres around the camera (sideways)
const BOX_BELOW = 6;                // metres below the camera
const BOX_ABOVE = 16;               // metres above the camera
const BOX_HEIGHT = BOX_BELOW + BOX_ABOVE;
const SHUTTER = 1 / 50;             // how long the "camera" exposes each picture (streak length)

export interface SnowfallLook {
    flakes: number;         // how many (0 = no snow)
    fallSpeed: number;      // metres per second downwards
    wind: [number, number]; // sideways drift (x, z), metres per second
    gusts: number;          // how much the wind swirls
    size: number;           // flake radius in metres
}

export const NO_SNOW: SnowfallLook = { flakes: 0, fallSpeed: 1, wind: [0, 0], gusts: 0, size: 0.03 };

let look: SnowfallLook = NO_SNOW;
let mesh: pc.Mesh;
let entity: pc.Entity;
let time = 0;

// Each flake: position (x, y, z), its own fall speed, sway phase, size
const flakePosition = new Float32Array(MAX_FLAKES * 3);
const flakeSpeed = new Float32Array(MAX_FLAKES);
const flakePhase = new Float32Array(MAX_FLAKES);
const flakeSize = new Float32Array(MAX_FLAKES);

const positions = new Float32Array(MAX_FLAKES * 4 * 3);
const lastCamera = new pc.Vec3();
const cameraVelocity = new pc.Vec3();
let hasLastCamera = false;

// A soft round dot (bright middle, fading edge)
function createFlakeTexture(): pc.Texture {
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.45, 'rgba(255,255,255,0.75)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    const texture = new pc.Texture(app.graphicsDevice, {
        name: 'Snowflake',
        format: pc.PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR
    });
    texture.setSource(canvas);
    return texture;
}

export function createSnowfall() {
    // Scatter the flakes through the box
    for (let i = 0; i < MAX_FLAKES; i++) {
        flakePosition[i * 3] = (Math.random() * 2 - 1) * BOX_HALF;
        flakePosition[i * 3 + 1] = Math.random() * BOX_HEIGHT - BOX_BELOW;
        flakePosition[i * 3 + 2] = (Math.random() * 2 - 1) * BOX_HALF;
        flakeSpeed[i] = 0.7 + Math.random() * 0.6;
        flakePhase[i] = Math.random() * Math.PI * 2;
        flakeSize[i] = 0.6 + Math.random() * 0.8;
    }

    // Corners of each square and their texture coordinates never change
    const uvs = new Float32Array(MAX_FLAKES * 4 * 2);
    const indices = new Uint32Array(MAX_FLAKES * 6);
    for (let i = 0; i < MAX_FLAKES; i++) {
        uvs.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
        const v = i * 4;
        indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }

    // (flakes aren't shaded, but the shader still expects normals)
    const normals = new Float32Array(MAX_FLAKES * 4 * 3);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;

    mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setUvs(0, uvs);
    mesh.setIndices(indices);
    mesh.update();

    // Flakes glow softly instead of being shaded (they are tiny and
    // lit from every side by the bright overcast sky)
    const texture = createFlakeTexture();
    const material = new pc.StandardMaterial();
    material.useLighting = false;
    material.diffuse = new pc.Color(0, 0, 0);
    material.emissive = new pc.Color(0.95, 0.97, 1);
    material.emissiveIntensity = 1.1;
    material.opacityMap = texture;
    material.opacityMapChannel = 'a';
    material.blendType = pc.BLEND_NORMAL;
    material.depthWrite = false;
    material.cull = pc.CULLFACE_NONE;
    material.update();
    followsLight(material, 1.1);        // (dim at night: particleLight.ts)

    const meshInstance = new pc.MeshInstance(mesh, material);
    meshInstance.cull = false;

    entity = new pc.Entity('Snowfall');
    entity.addComponent('render', { meshInstances: [meshInstance], castShadows: false, receiveShadows: false });
    entity.enabled = false;
    app.root.addChild(entity);

    // Runs every frame, also while the menu is open (so you can see
    // the weather you pick)
    app.on('update', updateSnowfall);
}

export function setSnowfall(newLook: SnowfallLook) {
    look = newLook;
    if (entity) entity.enabled = look.flakes > 0 && !hidden;
}

// Wraps a number into the range [-half, half)
function wrap(value: number, half: number): number {
    const size = half * 2;
    return ((value + half) % size + size) % size - half;
}

const right = new pc.Vec3();
const up = new pc.Vec3();

// Under cover (the Glacier Palace, under the ice): no snow falls there
let covered = false;
// ...nor indoors (your home, an igloo: player.ts says when)
let indoors = false;
// ...nor in the ski room (skiRoom.ts)
let away = false;
let hidden = false;
export function setSnowfallHidden(hide: boolean) {
    covered = hide;
    showOrHide();
}
export function setSnowfallIndoors(inside: boolean) {
    indoors = inside;
    showOrHide();
}
export function setSnowfallAway(on: boolean) {
    away = on;
    showOrHide();
}
function showOrHide() {
    hidden = covered || indoors || away;
    if (entity) entity.enabled = !hidden && look.flakes > 0;
}

function updateSnowfall(dt: number) {
    if (look.flakes <= 0 || !entity || hidden) return;
    dt = Math.min(dt, 0.1);
    time += dt;

    const camera = cameraEntity.getPosition();
    if (hasLastCamera && dt > 0) {
        // How fast the camera moves (ignore jumps like a restart)
        const moved = lastCamera.distance(camera);
        if (moved < 10) cameraVelocity.sub2(camera, lastCamera).mulScalar(1 / dt);
        else cameraVelocity.set(0, 0, 0);
    }
    lastCamera.copy(camera);
    hasLastCamera = true;

    right.copy(cameraEntity.right);
    up.copy(cameraEntity.up);

    const count = Math.min(MAX_FLAKES, look.flakes);
    const [windX, windZ] = look.wind;

    for (let i = 0; i < count; i++) {
        const p = i * 3;

        // Falling, drifting with the wind and swaying in the air
        const sway = Math.sin(time * 1.3 + flakePhase[i]) * (0.35 + look.gusts * 0.8);
        const swirl = Math.cos(time * 0.9 + flakePhase[i] * 1.7) * (0.35 + look.gusts * 0.8);
        const vx = windX + sway;
        const vy = -look.fallSpeed * flakeSpeed[i];
        const vz = windZ + swirl;

        // Stored relative to the camera: the box moves with it
        let x = flakePosition[p] + vx * dt - cameraVelocity.x * dt;
        let y = flakePosition[p + 1] + vy * dt - cameraVelocity.y * dt;
        let z = flakePosition[p + 2] + vz * dt - cameraVelocity.z * dt;
        x = wrap(x, BOX_HALF);
        z = wrap(z, BOX_HALF);
        y = wrap(y - (BOX_ABOVE - BOX_BELOW) / 2, BOX_HEIGHT / 2) + (BOX_ABOVE - BOX_BELOW) / 2;
        flakePosition[p] = x;
        flakePosition[p + 1] = y;
        flakePosition[p + 2] = z;

        // Fade flakes out near the edges of the box (no popping)
        const edge = Math.min(
            BOX_HALF - Math.abs(x), BOX_HALF - Math.abs(z),
            y + BOX_BELOW, BOX_ABOVE - y
        );
        // ...and right in front of the lens (they'd be big white blobs)
        const nearLens = Math.max(0, Math.min(1, (Math.hypot(x, y, z) - 0.8) / 1.2));
        const fade = Math.min(1, edge / 3) * nearLens;
        const radius = look.size * flakeSize[i] * fade;

        // Movement as seen by the camera, flattened onto the screen
        const mx = vx - cameraVelocity.x, my = vy - cameraVelocity.y, mz = vz - cameraVelocity.z;
        const sx = mx * right.x + my * right.y + mz * right.z;
        const sy = mx * up.x + my * up.y + mz * up.z;
        const screenSpeed = Math.hypot(sx, sy);
        // Direction of the streak (on the screen) and across it
        let ax: number, ay: number;
        if (screenSpeed > 0.001) { ax = sx / screenSpeed; ay = sy / screenSpeed; }
        else { ax = 0; ay = 1; }
        const halfLength = radius + screenSpeed * SHUTTER * 0.5;

        // Corners: along the streak and across it, in world space
        const alongX = (right.x * ax + up.x * ay) * halfLength;
        const alongY = (right.y * ax + up.y * ay) * halfLength;
        const alongZ = (right.z * ax + up.z * ay) * halfLength;
        const acrossX = (right.x * -ay + up.x * ax) * radius;
        const acrossY = (right.y * -ay + up.y * ax) * radius;
        const acrossZ = (right.z * -ay + up.z * ax) * radius;

        const cx = camera.x + x, cy = camera.y + y, cz = camera.z + z;
        const v = i * 12;
        positions[v] = cx - alongX - acrossX;  positions[v + 1] = cy - alongY - acrossY;  positions[v + 2] = cz - alongZ - acrossZ;
        positions[v + 3] = cx - alongX + acrossX; positions[v + 4] = cy - alongY + acrossY; positions[v + 5] = cz - alongZ + acrossZ;
        positions[v + 6] = cx + alongX + acrossX; positions[v + 7] = cy + alongY + acrossY; positions[v + 8] = cz + alongZ + acrossZ;
        positions[v + 9] = cx + alongX - acrossX; positions[v + 10] = cy + alongY - acrossY; positions[v + 11] = cz + alongZ - acrossZ;
    }

    // Unused flakes: squashed to nothing
    positions.fill(0, count * 12);

    mesh.setPositions(positions);
    mesh.update(pc.PRIMITIVE_TRIANGLES, false);
}
