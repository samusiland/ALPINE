import * as pc from 'playcanvas';
import { app } from './engine';
import { player, CRASH_DURATION } from './player';
import { surfaceHeight } from './world/heightfield';
import { buildSki, scatterGear, setTumble } from './skier';
import { MeshBuilder } from './meshBuilder';
import { skiMaterial, poleMaterial } from './materials';
import { showTrick } from './hud';
import { burst, thump } from './audio';

// --------------------------------------------------
// YARD SALE
//
// A big crash (fast, or a long drop): you cartwheel down the slope and
// your skis and poles are torn off and thrown about, landing scattered
// over the snow (now and then a ski sticks up out of it). You get up on
// foot and walk round picking them up; with all four back you step into
// your skis again.
// --------------------------------------------------

const YARD_SPEED = 15;          // m/s (54 km/h): crash faster than this and it's a yard sale
const YARD_DROP = 16;           // ...or landing this fast (m/s down)
const PICK_UP = 1.8;            // m: close enough to pick a thing up
const TOO_FAR = 400;            // m: walked off (a lift, a taxi): the gear is brought to you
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
let tumbleLeft = 0;             // seconds of cartwheeling left
let tumbleRate = 0;             // degrees a second
let roll = 0;
let wasScattered = false;
const rotation = new pc.Quat();

// (resortGame.ts: no yard sales in the middle of a race)
export function setYardSaleBlocked(fn: () => boolean) {
    blocked = fn;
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
}

function makeItem(name: string, mesh: pc.Mesh, material: pc.Material, side: number): Item {
    const entity = new pc.Entity(name);
    entity.addComponent('render', { meshInstances: [new pc.MeshInstance(mesh, material)], castShadows: true });
    app.root.addChild(entity);
    const h = player.heading * Math.PI / 180;
    const fx = Math.sin(h), fz = Math.cos(h);
    const v = lastSpeed * (0.3 + Math.random() * 0.5);
    const out = (Math.random() * 2.5 + 0.5) * side;
    return {
        name, entity,
        x: player.x + side * 0.2, y: player.y + 0.4, z: player.z,
        vx: fx * v + fz * out, vy: 3 + Math.random() * 4.5, vz: fz * v - fx * out,
        yaw: player.heading, pitch: 0, roll: 0,
        spinYaw: (Math.random() - 0.5) * 1200, spinPitch: (Math.random() - 0.5) * 900, spinRoll: (Math.random() - 0.5) * 700,
        resting: false, sliding: false, stuck: false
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
    tumbleRate = 480 + lastSpeed * 12;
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
    if (!item.sliding) item.vy -= 9.81 * dt;
    item.x += item.vx * dt;
    item.y += item.vy * dt;
    item.z += item.vz * dt;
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
    const speed = Math.hypot(item.vx, item.vz);
    const slower = Math.max(0, speed - 7 * dt);
    if (speed > 0) { item.vx *= slower / speed; item.vz *= slower / speed; }
    item.spinYaw *= Math.exp(-4 * dt);
    item.pitch += (Math.round(item.pitch / 180) * 180 - item.pitch) * Math.min(1, dt * 8);
    item.roll += (Math.round(item.roll / 180) * 180 - item.roll) * Math.min(1, dt * 8);
    if (slower < 0.15) item.resting = true;
}

function place(item: Item) {
    let y = item.y;
    if (item.resting && !item.stuck) y = surfaceHeight(item.x, item.z) + 0.03;
    item.entity.setPosition(item.x, y, item.z);
    rotation.setFromEulerAngles(item.pitch, item.yaw, item.roll);
    item.entity.setRotation(rotation);
}

const ARROWS = ['↑', '↖', '←', '↙', '↓', '↘', '→', '↗'];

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
    if (player.crashTimer > lastCrash + 0.5 && !player.gearScattered && !player.onFoot && !player.climbing
        && (lastSpeed >= YARD_SPEED || lastFall <= -YARD_DROP) && !blocked()) {
        start();
    }
    lastCrash = player.crashTimer;
    lastSpeed = player.speed;
    lastFall = player.airborne ? player.verticalVelocity : 0;

    if (!player.gearScattered) return;

    // cartwheeling down the slope, then rolling out flat on the snow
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

    // picking things up
    let nearest: Item | null = null;
    let nearestDistance = Infinity;
    for (const item of items) {
        const d = Math.hypot(item.x - player.x, item.z - player.z);
        if (d < PICK_UP) {
            item.entity.destroy();
            items = items.filter(i => i !== item);
            showTrick(`GOT YOUR ${item.name}`, 1.2);
            burst({ volume: 0.25, seconds: 0.12, frequency: 2400, type: 'bandpass', q: 2 });
            continue;
        }
        if (d < nearestDistance) { nearestDistance = d; nearest = item; }
    }

    if (items.length === 0 || nearestDistance > TOO_FAR) {
        // all of it back (or brought to you): skis on
        if (items.length) showTrick('A FRIENDLY SKIER BROUGHT YOUR GEAR', 2);
        else showTrick('ALL YOUR GEAR BACK · SKIS ON', 1.8);
        clear();
        player.gearScattered = false;
        wasScattered = false;
        player.gearChange = 'on';
        player.gearProgress = 0;
        return;
    }

    const bearing = Math.atan2(nearest!.x - player.x, nearest!.z - player.z) * 180 / Math.PI;
    const turn = ((bearing - player.heading) % 360 + 540) % 360 - 180;
    const arrow = ARROWS[((Math.round(turn / 45) % 8) + 8) % 8];
    showHint(`YARD SALE! PICK UP YOUR GEAR · ${items.length} LEFT\n${nearest!.name} ${arrow} ${Math.round(nearestDistance)} M`);
}
