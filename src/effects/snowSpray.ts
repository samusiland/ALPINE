import * as pc from 'playcanvas';
import { followsLight } from './particleLight';
import { app, cameraEntity } from '../engine';
import { groundHeight, offPisteAmount, rockAt } from '../world/ground';
import { player } from '../player';
import { snowHere } from '../snowConditions';
import { fall } from '../falls';

// --------------------------------------------------
// SNOW SPRAY
//
// Soft clouds of snow dust thrown up by the skis. Each particle is a small
// see-through picture of a soft puff that always faces the camera (a
// "billboard"). All particles live in ONE mesh that is rebuilt every
// frame, so hundreds of them cost a single draw call.
//
// Where the snow comes from:
//   carving       -> a thin fan cut off by the outside ski's edge, more
//                    the harder the turn pulls
//   skidding      -> a low wide sheet scraped off sideways
//   braking       -> spray pushed ahead of the skis
//   hockey stop   -> a big billowing cloud
//   deep powder   -> a plume behind the skier, and on every turn a big
//                    billowing cloud thrown off the outside of the turn,
//                    up to the face in deep fast turns ("face shots")
//   landing/crash -> a burst of snow
// --------------------------------------------------

const MAX_PARTICLES = 1800;
const GRAVITY = 3.5;        // snow dust falls slowly
const AIR_DRAG = 2.2;       // and quickly loses its speed in the air

interface Particle {
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    age: number;
    life: number;           // seconds it lasts
    size: number;           // starting size (metres)
    growth: number;         // how much bigger it gets by the end
    opacity: number;
}

const particles: Particle[] = [];
let nextParticle = 0;

const positions = new Float32Array(MAX_PARTICLES * 4 * 3);
const uvs = new Float32Array(MAX_PARTICLES * 4 * 2);
const colors = new Uint8Array(MAX_PARTICLES * 4 * 4);
let mesh: pc.Mesh;

const emitTimers = { carve: 0, skid: 0, brake: 0, powder: 0, powderTurn: 0, faceShot: 0, fall: 0, shakeOff: 0, rubble: 0 };
let lastCrashTimer = 0;
let rocky = 0;                  // 0..1 falling over bare rock

// ---------- THE PUFF PICTURE ----------
// A soft round blob with a slightly uneven edge, drawn once on a canvas
function createPuffTexture(): pc.Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Several overlapping soft circles make a natural, lumpy cloud shape
    for (let i = 0; i < 9; i++) {
        const angle = (i / 9) * Math.PI * 2;
        const distance = i === 0 ? 0 : 14 + (i % 3) * 5;
        const cx = size / 2 + Math.cos(angle) * distance;
        const cy = size / 2 + Math.sin(angle) * distance;
        const radius = i === 0 ? 46 : 30 + (i % 2) * 8;

        const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
        gradient.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
        gradient.addColorStop(0.5, 'rgba(255, 255, 255, 0.25)');
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, size, size);
    }

    const texture = new pc.Texture(app.graphicsDevice, {
        name: 'Snow Puff',
        width: size,
        height: size,
        format: pc.PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR
    });
    texture.setSource(canvas);
    return texture;
}

export function createSnowSpray() {
    for (let i = 0; i < MAX_PARTICLES; i++) {
        particles.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 0, size: 0, growth: 0, opacity: 0 });

        // Each particle is a square made of 2 triangles
        uvs.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
    }

    const indices = new Uint32Array(MAX_PARTICLES * 6);
    for (let i = 0; i < MAX_PARTICLES; i++) {
        const v = i * 4;
        indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }

    const normals = new Float32Array(MAX_PARTICLES * 4 * 3);
    for (let i = 0; i < MAX_PARTICLES * 4; i++) normals[i * 3 + 1] = 1;

    mesh = new pc.Mesh(app.graphicsDevice);
    mesh.setPositions(positions);
    mesh.setNormals(normals);
    mesh.setUvs(0, uvs);
    mesh.setColors32(colors);
    mesh.setIndices(indices);
    mesh.update();

    // Unlit: the snow's brightness comes from its vertex colours
    const material = new pc.StandardMaterial();
    material.useLighting = false;
    material.diffuse = new pc.Color(0, 0, 0);
    material.emissive = new pc.Color(1, 1, 1);
    material.emissiveVertexColor = true;
    material.opacityMap = createPuffTexture();
    material.opacityMapChannel = 'a';
    material.opacityVertexColor = true;
    material.opacityVertexColorChannel = 'a';
    material.blendType = pc.BLEND_NORMAL;
    material.depthWrite = false;
    material.cull = pc.CULLFACE_NONE;
    material.update();
    followsLight(material, 1);          // (dim at night: particleLight.ts)

    const meshInstance = new pc.MeshInstance(mesh, material);
    meshInstance.cull = false;

    const entity = new pc.Entity('Snow Spray');
    entity.addComponent('render', { meshInstances: [meshInstance], castShadows: false });
    app.root.addChild(entity);
}

// ---------- SPAWNING ----------

function random(min: number, max: number): number {
    return min + Math.random() * (max - min);
}

function spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    life: number, size: number, growth: number, opacity: number
) {
    const p = particles[nextParticle];
    nextParticle = (nextParticle + 1) % MAX_PARTICLES;

    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.age = 0;
    p.life = life;
    p.size = size;
    p.growth = growth;
    p.opacity = opacity;
}

// Directions relative to the skier
function directions() {
    const h = player.heading * Math.PI / 180;
    return {
        forwardX: Math.sin(h), forwardZ: Math.cos(h),
        leftX: Math.cos(h), leftZ: -Math.sin(h)
    };
}

// A burst of snow all around the skier (landings and crashes)
function burst(count: number, strength: number) {
    const { forwardX, forwardZ } = directions();

    for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const outward = random(1, 3.5) * strength;

        spawn(
            player.x + random(-0.4, 0.4), player.y + 0.1, player.z + random(-0.6, 0.6),
            Math.cos(angle) * outward + forwardX * player.speed * 0.4,
            random(0.8, 2.5) * strength,
            Math.sin(angle) * outward + forwardZ * player.speed * 0.4,
            random(0.9, 1.8), random(0.25, 0.45), random(3, 5), random(0.5, 0.8)
        );
    }
}

// Runs an emitter: makes `rate` particles per second
function emit(key: keyof typeof emitTimers, rate: number, dt: number, make: () => void) {
    if (rate <= 0) {
        emitTimers[key] = 0;
        return;
    }

    emitTimers[key] += dt * rate;

    while (emitTimers[key] >= 1) {
        make();
        emitTimers[key] -= 1;
    }
}

// Snow thrown off a shovel (resort/avalancheRescue.ts)
export function throwSnow(x: number, y: number, z: number, vx: number, vy: number, vz: number, amount = 10) {
    for (let i = 0; i < amount; i++) {
        spawn(x + random(-0.1, 0.1), y + random(-0.05, 0.1), z + random(-0.1, 0.1),
            vx * random(0.7, 1.15) + random(-0.4, 0.4), vy * random(0.7, 1.2), vz * random(0.7, 1.15) + random(-0.4, 0.4),
            random(0.5, 0.9), random(0.05, 0.12), random(0.25, 0.6), random(0.35, 0.65));
    }
}

// A helicopter's rotor blowing up the snow under it (resort/helicopter.ts):
// a ring of snow rushing out sideways and billowing up. `strength` 0..1
// (more the closer it is to the ground)
let washTimer = 0;
export function rotorWash(dt: number, x: number, z: number, strength: number) {
    if (strength <= 0.02) { washTimer = 0; return; }
    washTimer += dt * 220 * strength;
    while (washTimer >= 1) {
        washTimer -= 1;
        const a = Math.random() * Math.PI * 2, r = random(1, 5);
        const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
        const out = random(7, 15) * (0.5 + 0.5 * strength);
        spawn(px, groundHeight(px, pz) + 0.3, pz,
            Math.cos(a) * out, random(1.5, 4.5) * strength, Math.sin(a) * out,
            random(1.5, 2.8), random(0.8, 1.5), random(4, 7), random(0.4, 0.65) * (0.4 + 0.6 * strength));
    }
}

// ---------- EVERY FRAME ----------

const right = new pc.Vec3();
const up = new pc.Vec3();

export function updateSnowSpray(
    dt: number,
    onSnow: boolean,
    steering: number,
    braking: boolean,
    hockeyStopping: boolean,
    landedThisFrame: boolean
) {
    // (bare rock throws no snow)
    onSnow = onSnow && player.onRock < 0.5;
    const speed = player.speed;
    const speedFactor = Math.min(1, speed / 20);
    const { forwardX, forwardZ, leftX, leftZ } = directions();

    // Skier's own movement, partly carried by the snow
    const carryX = forwardX * speed * 0.35;
    const carryZ = forwardZ * speed * 0.35;

    // The snow today: ice throws almost nothing up, slush throws heavy
    // wet clumps, a frozen crust holds the powder down (snowConditions.ts)
    const snow = snowHere(player.x, player.z);
    const loose = 1 - 0.7 * snow.ice + 0.5 * snow.wet;

    // --- Carving: a thin fan of snow cut off by the edge of the outside
    // ski at its tail; the harder the turn pulls, the more ---
    const turnSide = -Math.sign(player.edge);          // the outside of the turn (left turn -> right)
    const pull = Math.min(1, Math.abs(player.turnForce) / 16);
    const carving = onSnow && !braking && speed > 5 && Math.abs(player.edge) > 0.05;
    emit('carve', carving ? (15 + 75 * pull) * speedFactor * (1 - 0.5 * player.skid) * loose : 0, dt, () => {
        const along = random(-0.9, -0.3);                // from the tail half of the ski
        const sx = player.x + leftX * 0.18 * turnSide + forwardX * along;
        const sz = player.z + leftZ * 0.18 * turnSide + forwardZ * along;
        const sideways = random(1.5, 4.5) * speedFactor * (0.5 + pull);

        spawn(
            sx, groundHeight(sx, sz) + 0.04, sz,
            carryX + leftX * sideways * turnSide, random(0.8, 2.2) * (0.4 + pull) * speedFactor + 0.3, carryZ + leftZ * sideways * turnSide,
            random(0.5, 1.1), random(0.1, 0.2), random(2.5, 4), random(0.45, 0.7)
        );
    });

    // --- Skidding: the edges scrape the snow off sideways along the whole
    // ski, a low wide sheet of it, more the harder they slide ---
    const skidding = onSnow && !braking && speed > 3 && player.skid > 0.12 && Math.abs(player.edge) > 0.05;
    emit('skid', skidding ? 160 * player.skid * Math.min(1, speed / 12) * loose : 0, dt, () => {
        const along = random(-0.8, 0.8);
        const sx = player.x + leftX * 0.25 * turnSide + forwardX * along;
        const sz = player.z + leftZ * 0.25 * turnSide + forwardZ * along;
        const push = random(1.5, 4) * Math.min(1.5, speed / 10) * (0.5 + player.skid);

        spawn(
            sx, groundHeight(sx, sz) + 0.04, sz,
            carryX * 0.8 + leftX * push * turnSide, random(0.4, 1.6), carryZ * 0.8 + leftZ * push * turnSide,
            random(0.7, 1.4), random(0.14, 0.26), random(2.5, 4.5), random(0.45, 0.75)
        );
    });

    // --- Braking and hockey stops: snow is pushed out from under the skis ---
    const brakeRate = onSnow && braking && speed > 2 ? (hockeyStopping ? 260 : 90) * Math.min(1, speed / 12) * loose : 0;
    emit('brake', brakeRate, dt, () => {
        const outside = hockeyStopping ? -steering : (Math.random() > 0.5 ? 1 : -1);
        const sx = player.x + forwardX * random(-0.6, 0.8);
        const sz = player.z + forwardZ * random(-0.6, 0.8);
        const push = random(2, hockeyStopping ? 7 : 4) * Math.min(1, speed / 10);

        spawn(
            sx, groundHeight(sx, sz) + 0.05, sz,
            forwardX * speed * 0.6 + leftX * push * outside * (hockeyStopping ? 1 : 0.4),
            random(0.8, hockeyStopping ? 3 : 1.8),
            forwardZ * speed * 0.6 + leftZ * push * outside * (hockeyStopping ? 1 : 0.4),
            random(hockeyStopping ? 1.4 : 0.8, hockeyStopping ? 2.6 : 1.4),
            random(0.18, 0.32), random(3, 5), random(0.5, 0.8)
        );
    });

    // --- Deep powder: a light plume thrown up from the ski tails ---
    // (behind the skier and quick to settle: the skier stays in sight,
    // standing on the snow, not wrapped in a cloud)
    const powder = offPisteAmount(player.x, player.z) * (1 - 0.8 * snow.crust);
    emit('powder', onSnow && speed > 3 ? powder * 45 * speedFactor : 0, dt, () => {
        const back = random(0.9, 1.4);
        const sx = player.x + random(-0.2, 0.2) - forwardX * back;
        const sz = player.z + random(-0.2, 0.2) - forwardZ * back;

        spawn(
            sx, groundHeight(sx, sz) + 0.05, sz,
            carryX * 0.4 + random(-0.6, 0.6), random(0.6, 1.8) * (0.6 + speedFactor), carryZ * 0.4 + random(-0.6, 0.6),
            random(0.8, 1.4), random(0.12, 0.22), random(1.2, 2.2), random(0.3, 0.5)
        );
    });

    // Powder turns: the outside of the skis throws a wave of snow up and
    // out, which hangs in the air as a cloud
    const turning = onSnow && Math.abs(player.edge) > 0.1 && speed > 5;
    emit('powderTurn', turning ? powder * 120 * speedFactor * Math.min(1, Math.abs(player.edge) * 1.5) : 0, dt, () => {
        const outside = turnSide;
        // (from the tails, on the outside of the turn: a fan of snow
        // thrown up and out, away from the skier)
        const sx = player.x + leftX * 0.45 * outside + forwardX * random(-1.3, -0.4);
        const sz = player.z + leftZ * 0.45 * outside + forwardZ * random(-1.3, -0.4);
        const out = random(2, 5) * speedFactor;

        spawn(
            sx, groundHeight(sx, sz) + 0.1, sz,
            carryX * 0.5 + leftX * out * outside, random(1.5, 3.8) * speedFactor + 0.5, carryZ * 0.5 + leftZ * out * outside,
            random(1.1, 2), random(0.18, 0.32), random(1.8, 3.2), random(0.32, 0.5)
        );
    });

    // Face shots: deep and fast, snow puffs up in front of the chest
    emit('faceShot', turning && speed > 13 ? powder * 12 * speedFactor : 0, dt, () => {
        const sx = player.x + forwardX * random(0.6, 1.4) + leftX * random(-0.5, 0.5);
        const sz = player.z + forwardZ * random(0.6, 1.4) + leftZ * random(-0.5, 0.5);

        spawn(
            sx, groundHeight(sx, sz) + random(0.6, 1.4), sz,
            forwardX * speed * 0.8, random(0.5, 1.6), forwardZ * speed * 0.8,
            random(0.6, 1.1), random(0.3, 0.5), random(2, 3.5), random(0.35, 0.55)
        );
    });

    // --- Landings and crashes ---
    if (landedThisFrame && rockAt(player.x, player.z) < 0.5) {
        const strength = Math.min(1.5, 0.4 + player.landingCompression * 4);
        burst(Math.round(25 + 40 * strength), strength);
    }

    if (player.crashTimer > lastCrashTimer + 0.5) {
        // (losing it: the skis scrape; the big one comes as the body lands)
        if (player.sledding) burst(90, 1.4);
        else if (player.fallCause === 'rocks') burst(3, 0.5);
        else burst(26, 0.7);
    }
    lastCrashTimer = player.crashTimer;
    // chunks of avalanche debris bursting on the skis; lumps kicked up off the pile
    for (const c of player.smashed) {
        for (let i = 0; i < 10 + 40 * c.size; i++) {
            spawn(c.x + random(-1, 1) * c.size, c.y + random(0.05, 1) * c.size, c.z + random(-1, 1) * c.size,
                forwardX * speed * random(0.3, 0.9) + random(-1.8, 1.8), random(0.6, 3), forwardZ * speed * random(0.3, 0.9) + random(-1.8, 1.8),
                random(0.5, 1), random(0.05, 0.15), random(0.8, 2), random(0.5, 0.8));
        }
    }
    player.smashed.length = 0;
    emit('rubble', player.rubble > 0.3 && speed > 2 && !player.airborne ? 45 * player.rubble * Math.min(1, speed / 9) : 0, dt, () => {
        const sx = player.x + forwardX * random(-0.7, 0.9) + leftX * random(-0.4, 0.4), sz = player.z + forwardZ * random(-0.7, 0.9) + leftZ * random(-0.4, 0.4);
        spawn(sx, groundHeight(sx, sz) + 0.05, sz, forwardX * speed * 0.5 + random(-1.2, 1.2), random(0.6, 2.2), forwardZ * speed * 0.5 + random(-1.2, 1.2), random(0.4, 0.8), random(0.04, 0.1), random(0.8, 2), random(0.5, 0.8));
    });
    // (hardly any snow on bare rock, only what lies in its cracks. What's
    // under you counts, also while you bounce over it)
    const bare = fall.active ? Math.max(0, Math.min(1, (rockAt(player.x, player.z) - 0.1) / 0.4)) : 0;
    rocky = Math.max(bare, rocky - dt * 1.5);
    const snowy = 1 - 0.95 * rocky;
    if (fall.impact > 0) {
        // the body hits the snow: up all round, and a wave thrown on ahead
        const hard = fall.impact;
        burst(Math.round((24 + 30 * hard) * snowy), 0.9 + 0.6 * hard);
        for (let i = 0; i < 50 * hard * snowy; i++) {
            const out = random(-1, 1), on = random(0.35, 1) * (speed + 3);
            const sx = player.x + forwardX * random(0, 0.8) + leftX * out * 0.5, sz = player.z + forwardZ * random(0, 0.8) + leftZ * out * 0.5;
            spawn(sx, groundHeight(sx, sz) + 0.15, sz,
                forwardX * on + leftX * out * 2.6, random(1.2, 3.6) * (0.6 + 0.5 * hard), forwardZ * on + leftZ * out * 2.6,
                random(0.7, 1.4), random(0.07, 0.2), random(1.5, 3), random(0.35, 0.65));
        }
    }
    // sliding along: the body ploughs, snow curls up at both sides and over it
    emit('fall', fall.down > 0.5 && speed > 1.5 ? (24 + 80 * Math.min(1, speed / 14)) * snowy : 0, dt, () => {
        const s = Math.random() < 0.5 ? -1 : 1, along = random(-0.7, 0.5);
        const sx = player.x + forwardX * along + leftX * s * random(0.3, 0.55), sz = player.z + forwardZ * along + leftZ * s * random(0.3, 0.55);
        const up = Math.min(1.3, 0.35 + speed / 14);
        spawn(sx, groundHeight(sx, sz) + 0.08, sz,
            forwardX * speed * random(0.25, 0.6) + leftX * s * random(1.2, 3.4) * up, random(0.8, 2.4) * up, forwardZ * speed * random(0.25, 0.6) + leftZ * s * random(1.2, 3.4) * up,
            random(0.5, 1), random(0.07, 0.17), random(1.6, 3), random(0.3, 0.5));
    });
    // getting up: the snow falls off your jacket
    emit('shakeOff', fall.active && fall.down > 0.15 && fall.down < 0.85 && player.crashTimer < 0.9 ? 34 * snowy : 0, dt, () => {
        const sx = player.x + random(-0.35, 0.35), sz = player.z + random(-0.35, 0.35);
        spawn(sx, groundHeight(sx, sz) + random(0.4, 1.1), sz, random(-0.4, 0.4), random(-0.6, 0.2), random(-0.4, 0.4), random(0.4, 0.8), random(0.05, 0.12), random(1, 2), random(0.4, 0.6));
    });

    // ---------- MOVE AND DRAW ----------
    const drag = Math.exp(-AIR_DRAG * dt);

    // Billboards face the camera: build each square from the camera's
    // right and up directions
    right.copy(cameraEntity.right);
    up.copy(cameraEntity.up);

    for (let i = 0; i < MAX_PARTICLES; i++) {
        const p = particles[i];
        const v = i * 4;

        p.age += dt;

        if (p.age >= p.life) {
            // Dead: shrink to nothing
            positions.fill(0, v * 3, v * 3 + 12);
            colors.fill(0, v * 4, v * 4 + 16);
            continue;
        }

        p.vx *= drag;
        p.vz *= drag;
        p.vy = p.vy * drag - GRAVITY * dt;

        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;

        // Settle on the snow instead of falling through it
        const ground = groundHeight(p.x, p.z) + 0.05;
        if (p.y < ground) {
            p.y = ground;
            p.vy = 0;
        }

        const t = p.age / p.life;
        const half = (p.size * (1 + p.growth * Math.sqrt(t))) / 2;

        // Fade in quickly, fade out slowly
        const alpha = p.opacity * Math.min(1, t * 8) * Math.pow(1 - t, 1.4);

        const rx = right.x * half, ry = right.y * half, rz = right.z * half;
        const ux = up.x * half, uy = up.y * half, uz = up.z * half;

        positions.set([
            p.x - rx - ux, p.y - ry - uy, p.z - rz - uz,
            p.x + rx - ux, p.y + ry - uy, p.z + rz - uz,
            p.x + rx + ux, p.y + ry + uy, p.z + rz + uz,
            p.x - rx + ux, p.y - ry + uy, p.z - rz + uz
        ], v * 3);

        // Sunlit on top, slightly blue-grey underneath: looks like a real cloud
        const a = alpha * 255;
        colors.set([
            214, 224, 238, a,
            214, 224, 238, a,
            255, 255, 255, a,
            255, 255, 255, a
        ], v * 4);
    }

    mesh.setPositions(positions);
    mesh.setColors32(colors);
    mesh.update(pc.PRIMITIVE_TRIANGLES, false);
}
