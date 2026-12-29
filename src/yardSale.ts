import * as pc from 'playcanvas';
import { app } from './engine';
import { player, CRASH_DURATION } from './player';
import { surfaceHeight } from './world/ground';
import { buildSki, scatterGear, setTumble } from './skier';
import { MeshBuilder } from './meshBuilder';
import { skiMaterial, poleMaterial } from './materials';
import { showTrick } from './hud';
import { burst, thump } from './audio';

// --------------------------------------------------
// YARD SALE
//
// A big crash (fast, or a long drop): you go down hard and slide a long
// way on your side (no cartwheels: real skiers fall, they don't spin),
// and your skis and poles come off, sliding down with you and coming to rest
// close by (now and then a ski sticks up out of the snow). You get up on
// foot, and F clicks you back into them.
// --------------------------------------------------

const YARD_SPEED = 15;          // m/s (54 km/h): crash faster than this and it's a yard sale
const YARD_DROP = 16;           // ...or landing this fast (m/s down)
const HOLD_DOWN = CRASH_DURATION - 0.45;   // the crash timer while tumbling (lying on the snow)

interface Item {
    name: string;
    entity: pc.Entity;
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    yaw: number; pitch: number; roll: number;
    spinYaw: number; spinPitch: number; spinRoll: number;
    resting: boolean;
    sliding: boolean;           // down on the snow, sliding to a stop
    offX: number; offZ: number; // where it comes to rest, from you
    stuck: boolean;             // a ski standing up in the snow
}

let items: Item[] = [];
let skiMesh: pc.Mesh | null = null;
let poleMesh: pc.Mesh | null = null;
let hint: HTMLDivElement | null = null;
let blocked: () => boolean = () => false;
let lastCrash = 0;
let lastSpeed = 0;
let lastFall = 0;
let tumbleLeft = 0;             // seconds held down, sliding
let tumbleRate = 0;             // degrees a second
let roll = 0;
let wasScattered = false;
const rotation = new pc.Quat();

// (resortGame.ts: no yard sales in the middle of a race)
export function setYardSaleBlocked(fn: () => boolean) {
    blocked = fn;
}

// (nor slow motion: main.ts)
export function yardSaleBlocked(): boolean {
    return blocked();
}

function meshes() {
    if (skiMesh) return;
    const ski = new MeshBuilder();
    buildSki(ski);
    skiMesh = ski.toMesh(app.graphicsDevice);
    // a pole lying along z: grip, shaft, basket, tip
    const pole = new MeshBuilder();
    pole.addBeam([0, 0, 0.6], [0, 0, -0.58], 0.009, [150, 154, 160], 6);
    pole.addBeam([0, 0, 0.6], [0, 0, 0.46], 0.017, [30, 30, 32], 8);
    pole.addCylinder(0, -0.006, -0.5, 0.045, 0.012, 10, [30, 30, 32]);
    poleMesh = pole.toMesh(app.graphicsDevice);
    // (shared by the scattered skis and poles, every yard sale: picking
    // the gear up removes them, and that must not destroy these. It did,
    // and the next yard sale drew destroyed meshes: the game froze)
    skiMesh.incRefCount();
    poleMesh.incRefCount();
}

// The loose ski and pole (shared: resort/iceFishing.ts sticks them
// upright in the snow beside the hole)
export function looseGear(): { ski: pc.Mesh; pole: pc.Mesh } {
    meshes();
    return { ski: skiMesh!, pole: poleMesh! };
}

function makeItem(name: string, mesh: pc.Mesh, material: pc.Material, side: number): Item {
    const entity = new pc.Entity(name);
    entity.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, material)], castShadows: true });
    app.root.addChild(entity);
    const h = player.heading * Math.PI / 180;
    const fx = Math.sin(h), fz = Math.cos(h);
    // (they come off and slide down with you, ending up close by)
    const v = lastSpeed * (0.3 + Math.random() * 0.15);
    const out = (Math.random() * 1.2 + 0.3) * side;
    const spot = Math.random() * Math.PI * 2;
    return {
        name, entity,
        x: player.x + side * 0.2, y: player.y + 0.4, z: player.z,
        vx: fx * v + fz * out, vy: 1 + Math.random() * 1.8, vz: fz * v - fx * out,
        yaw: player.heading, pitch: 0, roll: 0,
        spinYaw: (Math.random() - 0.5) * 500, spinPitch: (Math.random() - 0.5) * 300, spinRoll: (Math.random() - 0.5) * 300,
        resting: false, sliding: false, stuck: false,
        offX: Math.cos(spot) * (1.2 + Math.random() * 1.6), offZ: Math.sin(spot) * (1.2 + Math.random() * 1.6)
    };
}

function start() {
    meshes();
    clear();
    items = [
        makeItem('LEFT SKI', skiMesh!, skiMaterial, 1),
        makeItem('RIGHT SKI', skiMesh!, skiMaterial, -1),
        makeItem('LEFT POLE', poleMesh!, poleMaterial, 1),
        makeItem('RIGHT POLE', poleMesh!, poleMaterial, -1)
    ];
    player.gearScattered = true;
    wasScattered = true;
    scatterGear(true);
    tumbleLeft = Math.min(1.8, 0.5 + lastSpeed / 22);
    tumbleRate = 0;                     // (held down sliding: no cartwheel)
    roll = 0;
    showTrick('YARD SALE!', 2.2);
    burst({ volume: 0.5, seconds: 0.6, frequency: 900, brown: true });
    thump(0.6, 70, 0.3);
    thump(0.4, 60, 0.3, 0.35);
}

function clear() {
    for (const item of items) item.entity.destroy();
    items = [];
    scatterGear(false);
    setTumble(0);
    tumbleLeft = 0;
    roll = 0;
    if (hint) hint.style.display = 'none';
}

// The flying gear: thrown up, tumbling, bouncing and sliding to a stop
function fly(item: Item, dt: number) {
    if (item.resting) return;
    if (!item.sliding) {
        item.vy -= 9.81 * dt;
        item.x += item.vx * dt;
        item.y += item.vy * dt;
        item.z += item.vz * dt;
    }
    item.yaw += item.spinYaw * dt;
    if (!item.sliding) {
        item.pitch += item.spinPitch * dt;
        item.roll += item.spinRoll * dt;
    }
    const ground = surfaceHeight(item.x, item.z) + 0.03;
    if (item.y > ground && !item.sliding) return;
    item.y = ground;
    if (item.vy < -2.5) {
        // a bounce: snow sprays, it loses most of its speed
        item.vy = -item.vy * 0.3;
        item.vx *= 0.6; item.vz *= 0.6;
        item.spinYaw *= 0.6; item.spinPitch *= 0.4; item.spinRoll *= 0.4;
        // (a ski coming down tip or tail first can stick in the snow)
        const steep = Math.abs(Math.sin(item.pitch * Math.PI / 180));
        if (item.name.endsWith('SKI') && steep > 0.85 && Math.random() < 0.45) {
            item.stuck = true;
            item.resting = true;
            item.pitch = item.pitch > 0 ? 78 : -78;
            item.roll = 0;
            item.y = ground + 0.55;
        }
        return;
    }
    // sliding on the snow: lying flat, slowing down
    item.sliding = true;
    item.vy = 0;
    // (they slide down the slope alongside you, each at its own spot a
    // metre or two away, and come to rest when you do)
    const tx = player.x + item.offX, tz = player.z + item.offZ;
    const k = Math.min(1, dt * 2.2);
    const nx = item.x + (tx - item.x) * k, nz = item.z + (tz - item.z) * k;
    item.vx = (nx - item.x) / Math.max(dt, 1e-3); item.vz = (nz - item.z) / Math.max(dt, 1e-3);
    item.x = nx; item.z = nz;
    item.y = surfaceHeight(item.x, item.z) + 0.03;
    const speed = Math.hypot(item.vx, item.vz);
    const far = Math.hypot(tx - item.x, tz - item.z);
    item.spinYaw *= Math.exp(-4 * dt);
    item.pitch += (Math.round(item.pitch / 180) * 180 - item.pitch) * Math.min(1, dt * 8);
    item.roll += (Math.round(item.roll / 180) * 180 - item.roll) * Math.min(1, dt * 8);
    if (speed < 0.15 && player.speed < 0.3 && far < 0.3) item.resting = true;
}

function place(item: Item) {
    let y = item.y;
    if (item.resting && !item.stuck) y = surfaceHeight(item.x, item.z) + 0.03;
    item.entity.setPosition(item.x, y, item.z);
    rotation.setFromEulerAngles(item.pitch, item.yaw, item.roll);
    item.entity.setRotation(rotation);
}

function showHint(text: string) {
    if (!hint) {
        hint = document.createElement('div');
        hint.className = 'race-hint rescue-hint';
        document.querySelector('#hud')!.appendChild(hint);
    }
    hint.textContent = text;
    hint.style.display = text ? 'block' : 'none';
}

export function updateYardSale(dt: number) {
    // (a restart, a reset: the gear is back on your feet)
    if (wasScattered && !player.gearScattered) {
        clear();
        wasScattered = false;
    }

    // a new crash: big enough for a yard sale?
    if (player.crashTimer > lastCrash + 0.5 && !player.gearScattered && !player.onFoot && !player.climbing && !player.sledding
        && (lastSpeed >= YARD_SPEED || lastFall <= -YARD_DROP) && !blocked()) {
        start();
    }
    lastCrash = player.crashTimer;
    lastSpeed = player.speed;
    lastFall = player.airborne ? player.verticalVelocity : 0;

    if (!player.gearScattered) return;

    // held down on the snow while you slide (and any old roll settles out)
    if (tumbleLeft > 0) {
        tumbleLeft -= dt;
        roll += tumbleRate * dt;
        player.crashTimer = Math.max(player.crashTimer, HOLD_DOWN);
        lastCrash = player.crashTimer;
    } else if (roll !== 0) {
        const target = Math.ceil(roll / 360) * 360;
        roll = Math.min(target, roll + Math.max(90, (target - roll) * 4) * dt);
        if (roll >= target) roll = 0;
    }
    setTumble(roll % 360);

    for (const item of items) {
        fly(item, dt);
        place(item);
    }

    // up again: on foot, off to collect it all
    if (player.crashTimer <= 0 && !player.onFoot && !player.gearChange) {
        player.onFoot = true;
        player.speed = 0;
        player.walkSpeed = 0;
        player.heading += player.landedRotation;
        player.landedRotation = 0;
        player.carvingLean = 0;
    }
    if (!player.onFoot) {
        showHint('');
        return;
    }

    // standing there, your skis and poles beside you: F clicks you back
    // into them (player.ts ends the yard sale)
    showHint('YARD SALE! YOUR SKIS CAME OFF\nF: CLICK BACK INTO THEM');
}

// For tests
export function yardSaleItems() {
    return items;
}
