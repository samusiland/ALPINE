import * as pc from 'playcanvas';
import { app } from './engine';
import { MeshBuilder, type RGB } from './meshBuilder';
import { setMenuScenery } from './camera';
import { player } from './player';
import { allSkis, equippedItem, owns, type Item } from './equipment';
import { skiTexture, onDesignChanged } from './skiDesign';
import { buildSki, SKI_MODEL_LENGTH, SKI_MODEL_WAIST } from './skier';
import { setSnowfallAway } from './effects/snowfall';

// --------------------------------------------------
// YOUR SKI ROOM
//
// Every pair of skis you have stands in a wooden rack along the back
// wall of a ski room: pine boards, an oak floor, beams and warm lamps,
// a bench with your boots. Each pair has its own slot, in its own size
// and design; the slots of pairs you don't have yet stand empty. The
// menu's MY SKIS page (menu.ts) picks a pair and the camera slides along
// the rack to it, with a spotlight on it.
//
// The room is a set, not a place on the map: built once, it's put up
// high above wherever you are while the page is open (closed in on all
// sides, so the sun can't get in), and taken away again after.
// --------------------------------------------------

const WIDTH = 8.4;              // m, wall to wall (x)
const DEPTH = 4.6;              // back wall to front wall (z)
const HEIGHT = 2.9;
const SLOT = 0.6;               // m between pairs on the rack
const LEAN = 8;                 // degrees the skis lean back against the rack
const RACK_Z = 0.34;            // where the skis stand, out from the back wall
const ABOVE = 150;              // m above you, while it's open

const PINE: RGB = [196, 146, 94];
const OAK: RGB = [142, 98, 60];
const BEAM: RGB = [108, 72, 42];
const DARK: RGB = [48, 34, 24];
const IRON: RGB = [40, 40, 44];

let root: pc.Entity | null = null;
let open = false;
let selected = '';
let cameraX = 0;
let spot: pc.Entity | null = null;
let spotX = 0;
const pairs = new Map<string, { entity: pc.Entity; material: pc.StandardMaterial }>();
let skiMesh: pc.Mesh | null = null;
let bindingMesh: pc.Mesh | null = null;
let woodMaterial: pc.StandardMaterial | null = null;
const anchor = new pc.Vec3();

function slotX(index: number): number {
    return (index - (allSkis().length - 1) / 2) * SLOT;
}

// A little variety in each board's colour, as real wood has
function shade(color: RGB, seed: number, amount = 0.12): RGB {
    const f = 1 + (Math.sin(seed * 12.9898) * 43758.5453 % 1) * amount;
    return [Math.min(255, color[0] * f), Math.min(255, color[1] * f), Math.min(255, color[2] * f)];
}

function shell(): MeshBuilder {
    const b = new MeshBuilder();
    const hw = WIDTH / 2;
    // the floor: oak boards running across
    let n = 0;
    for (let z = 0.09; z < DEPTH; z += 0.18) b.addRoundedBox([0, -0.02, z], [WIDTH, 0.04, 0.175], 0.04, shade(OAK, n++));
    // the walls: upright pine boards (back, left, right, front)
    for (let x = -hw + 0.07; x < hw; x += 0.14) {
        b.addRoundedBox([x, HEIGHT / 2, -0.03], [0.135, HEIGHT, 0.05], 0.05, shade(PINE, n++));
        b.addRoundedBox([x, HEIGHT / 2, DEPTH + 0.03], [0.135, HEIGHT, 0.05], 0.05, shade(PINE, n++));
    }
    for (let z = 0.07; z < DEPTH; z += 0.14) {
        b.addRoundedBox([-hw - 0.03, HEIGHT / 2, z], [0.05, HEIGHT, 0.135], 0.05, shade(PINE, n++));
        b.addRoundedBox([hw + 0.03, HEIGHT / 2, z], [0.05, HEIGHT, 0.135], 0.05, shade(PINE, n++));
    }
    // (solid behind the boards, so not a chink of daylight gets in)
    b.addRoundedBox([0, HEIGHT / 2, -0.12], [WIDTH + 0.6, HEIGHT + 0.6, 0.12], 0.02, DARK);
    b.addRoundedBox([0, HEIGHT / 2, DEPTH + 0.12], [WIDTH + 0.6, HEIGHT + 0.6, 0.12], 0.02, DARK);
    b.addRoundedBox([-hw - 0.12, HEIGHT / 2, DEPTH / 2], [0.12, HEIGHT + 0.6, DEPTH + 0.6], 0.02, DARK);
    b.addRoundedBox([hw + 0.12, HEIGHT / 2, DEPTH / 2], [0.12, HEIGHT + 0.6, DEPTH + 0.6], 0.02, DARK);
    b.addRoundedBox([0, -0.12, DEPTH / 2], [WIDTH + 0.6, 0.12, DEPTH + 0.6], 0.02, DARK);
    // the ceiling: boards and three beams
    for (let x = -hw + 0.09; x < hw; x += 0.18) b.addRoundedBox([x, HEIGHT + 0.02, DEPTH / 2], [0.175, 0.04, DEPTH], 0.04, shade(PINE, n++, 0.08));
    b.addRoundedBox([0, HEIGHT + 0.12, DEPTH / 2], [WIDTH + 0.6, 0.12, DEPTH + 0.6], 0.02, DARK);
    for (const z of [0.9, 2.3, 3.7]) b.addRoundedBox([0, HEIGHT - 0.1, z], [WIDTH, 0.2, 0.16], 0.12, shade(BEAM, z));
    // skirting board along the back
    b.addRoundedBox([0, 0.06, 0.01], [WIDTH, 0.12, 0.03], 0.2, DARK);

    // ---- the rack ----
    const count = allSkis().length;
    const half = (count - 1) / 2 * SLOT + SLOT / 2 + 0.1;
    // a trough on the floor the tails stand in, a rail up top with
    // dividers the tips rest between, and brackets into the wall
    b.addRoundedBox([0, 0.05, RACK_Z], [half * 2, 0.1, 0.34], 0.15, shade(BEAM, 1));
    b.addRoundedBox([0, 0.11, RACK_Z + 0.14], [half * 2, 0.06, 0.04], 0.2, shade(BEAM, 2));
    b.addRoundedBox([0, 0.11, RACK_Z - 0.16], [half * 2, 0.06, 0.04], 0.2, shade(BEAM, 3));
    b.addRoundedBox([0, 1.42, 0.08], [half * 2, 0.09, 0.07], 0.2, shade(BEAM, 4));
    for (let i = 0; i <= count; i++) {
        const x = (i - count / 2) * SLOT;
        b.addRoundedBox([x, 1.42, 0.16], [0.04, 0.12, 0.16], 0.3, shade(BEAM, 5 + i));      // a divider
        b.addRoundedBox([x, 0.13, RACK_Z], [0.04, 0.08, 0.3], 0.3, shade(BEAM, 9 + i));       // and in the trough
    }
    for (const x of [-half + 0.05, 0, half - 0.05]) b.addRoundedBox([x, 1.3, 0.04], [0.05, 0.2, 0.08], 0.2, IRON);

    // ---- a bench along the right wall, your boots on it ----
    const bx = hw - 0.32;
    b.addRoundedBox([bx, 0.44, 2.4], [0.4, 0.06, 1.8], 0.15, shade(OAK, 77));
    for (const z of [1.65, 3.15]) b.addRoundedBox([bx, 0.21, z], [0.34, 0.42, 0.06], 0.15, shade(OAK, 78));
    for (const z of [2.05, 2.35]) {
        // a ski boot: sole, shell, cuff
        b.addRoundedBox([bx, 0.5, z], [0.12, 0.04, 0.31], 0.3, IRON);
        b.addRoundedBox([bx - 0.01, 0.58, z], [0.11, 0.14, 0.26], 0.45, [30, 32, 36]);
        b.addRoundedBox([bx - 0.03, 0.74, z], [0.12, 0.2, 0.14], 0.45, [30, 32, 36]);
    }
    // ---- a rug, and hooks with a jacket and a helmet on the left wall ----
    b.addRoundedBox([0, 0.005, 2.2], [3.2, 0.012, 1.6], 0.1, [120, 38, 30]);
    b.addRoundedBox([0, 0.008, 2.2], [2.9, 0.012, 1.3], 0.1, [150, 52, 40]);
    for (const z of [1.6, 2.4, 3.2]) b.addRoundedBox([-hw + 0.04, 1.75, z], [0.06, 0.03, 0.12], 0.3, IRON);
    b.addRoundedBox([-hw + 0.16, 1.45, 2.4], [0.2, 0.62, 0.44], 0.6, [150, 30, 24]);
    b.addEllipsoid([-hw + 0.14, 1.66, 3.2], [0.12, 0.11, 0.14], { color: [24, 30, 40] });
    // ---- the lamps: dark shades under the beams, a bulb in each ----
    for (const x of [-2.6, 0, 2.6]) {
        b.addBeam([x, HEIGHT - 0.2, 1.6], [x, HEIGHT - 0.6, 1.6], 0.006, IRON);
        b.addCone(x, HEIGHT - 0.78, 1.6, 0.2, 0.2, 18, DARK, DARK);
    }
    return b;
}

function material(gloss: number): pc.StandardMaterial {
    const m = new pc.StandardMaterial();
    m.diffuse = new pc.Color(1, 1, 1);
    m.diffuseVertexColor = true;
    m.gloss = gloss;
    m.useMetalness = true;
    m.metalness = 0;
    // (closed in: much less of the sky's light reaches in here)
    m.ambient = new pc.Color(0.35, 0.33, 0.3);
    m.update();
    return m;
}

function build() {
    root = new pc.Entity('Ski room');
    app.root.addChild(root);
    woodMaterial = material(0.32);
    const room = new pc.Entity('Ski room shell');
    room.addComponent('render', { meshInstances: [new pc.MeshInstance(shell().toMesh(app.graphicsDevice), woodMaterial)], castShadows: true, receiveShadows: true });
    root.addChild(room);

    // the lamps' glow
    const bulbs = new MeshBuilder();
    for (const x of [-2.6, 0, 2.6]) bulbs.addEllipsoid([x, HEIGHT - 0.8, 1.6], [0.06, 0.06, 0.06], { color: [255, 236, 200] });
    const glow = new pc.StandardMaterial();
    glow.emissive = new pc.Color(1, 0.86, 0.62);
    glow.emissiveIntensity = 3;
    glow.diffuse = new pc.Color(0, 0, 0);
    glow.update();
    const bulbEntity = new pc.Entity('Ski room bulbs');
    bulbEntity.addComponent('render', { meshInstances: [new pc.MeshInstance(bulbs.toMesh(app.graphicsDevice), glow)], castShadows: false });
    root.addChild(bulbEntity);
    for (const x of [-2.6, 0, 2.6]) {
        const light = new pc.Entity('Ski room lamp');
        light.addComponent('light', { type: 'omni', color: new pc.Color(1, 0.84, 0.64), intensity: 1.3, range: 7, castShadows: false });
        light.setLocalPosition(x, HEIGHT - 0.9, 1.6);
        root.addChild(light);
    }
    // the spotlight on the pair you're looking at
    spot = new pc.Entity('Ski room spot');
    spot.addComponent('light', {
        type: 'spot', color: new pc.Color(1, 0.95, 0.86), intensity: 2.4, range: 6,
        innerConeAngle: 14, outerConeAngle: 24, castShadows: true, shadowResolution: 1024, shadowBias: 0.04, normalOffsetBias: 0.04
    });
    root.addChild(spot);

    // the skis: one shape, stretched to each pair's size
    const ski = new MeshBuilder();
    buildSki(ski);
    skiMesh = ski.toMesh(app.graphicsDevice);
    // (every pair shares these two shapes, and PlayCanvas frees a shape when
    // the last thing showing it goes: the room keeps its own hold on them,
    // or taking away your only pair would free them under the next one)
    skiMesh.incRefCount();
    const binding = new MeshBuilder();
    binding.addRoundedBox([0, 0.028, 0], [0.062, 0.012, 0.34], 0.3, [18, 18, 20]);
    binding.addRoundedBox([0, 0.05, 0.19], [0.07, 0.04, 0.07], 0.35, [150, 154, 160]);
    binding.addRoundedBox([0, 0.052, -0.19], [0.07, 0.045, 0.1], 0.35, [150, 154, 160]);
    binding.addRoundedBox([0, 0.078, -0.215], [0.055, 0.018, 0.07], 0.4, [18, 18, 20]);
    bindingMesh = binding.toMesh(app.graphicsDevice);
    bindingMesh.incRefCount();
    allSkis().forEach((item, i) => placePair(item, i));
}

// A pair in its slot (or, if you don't have it, nothing)
function placePair(item: Item, index: number) {
    const old = pairs.get(item.id);
    // (already in the rack: only its picture changes)
    if (old && owns(item.id)) {
        old.material.diffuseMap = skiTexture(item);
        old.material.update();
        return;
    }
    if (old) { old.entity.destroy(); old.material.destroy(); pairs.delete(item.id); }
    if (!owns(item.id) || !root || !skiMesh || !bindingMesh || !woodMaterial) return;
    const spec = item.ski!;
    const material = new pc.StandardMaterial();
    material.diffuseVertexColor = true;
    material.diffuseMap = skiTexture(item);
    material.useMetalness = true;
    material.metalness = 0;
    material.gloss = 0.55;
    material.clearCoat = 1;
    material.clearCoatGloss = 0.92;
    material.ambient = new pc.Color(0.35, 0.33, 0.3);
    material.update();
    const slot = new pc.Entity(`Ski room pair ${item.id}`);
    slot.setLocalPosition(slotX(index), 0, RACK_Z);
    slot.setLocalEulerAngles(0, 180, 0);
    root.addChild(slot);
    const sx = spec.waist / SKI_MODEL_WAIST, sz = spec.length / SKI_MODEL_LENGTH;
    const lean = LEAN * Math.PI / 180;
    for (const side of [-1, 1]) {
        const ski = new pc.Entity('Ski');
        ski.addComponent('render', { meshInstances: [new pc.MeshInstance(skiMesh, material)], castShadows: true, receiveShadows: true });
        ski.setLocalPosition(side * (0.05 + 0.04 * sx), 0.1 + 0.78 * sz * Math.cos(lean), 0);
        ski.setLocalEulerAngles(-90 + LEAN, 0, 0);
        ski.setLocalScale(sx, 1, sz);
        slot.addChild(ski);
        const binding = new pc.Entity('Binding');
        binding.addComponent('render', { meshInstances: [new pc.MeshInstance(bindingMesh, woodMaterial)], castShadows: true });
        binding.setLocalScale(1 / sx, 1, 1 / sz);
        ski.addChild(binding);
    }
    pairs.set(item.id, { entity: slot, material });
}

// A pair's design changed, or you got a new pair: redraw it
export function refreshSkiRoom(id?: string) {
    if (!root) return;
    allSkis().forEach((item, i) => { if (!id || item.id === id) placePair(item, i); });
}
onDesignChanged(id => refreshSkiRoom(id));

// ---------- OPEN, CLOSE, LOOK AT A PAIR ----------

export function openSkiRoom(id = equippedItem('skis').id) {
    register();
    if (!root) build();
    else refreshSkiRoom();
    if (!open) {
        anchor.set(player.x, player.y + ABOVE, player.z);
        root!.setPosition(anchor);
        root!.enabled = true;
        open = true;
        selected = id;
        cameraX = spotX = slotX(Math.max(0, allSkis().findIndex(i => i.id === id)));
        cameraLength = allSkis().find(i => i.id === id)?.ski?.length ?? 1.7;
        setSnowfallAway(true);
        document.body.classList.add('ski-room');
    }
    selected = id;
}

export function closeSkiRoom() {
    if (!open) return;
    open = false;
    if (root) root.enabled = false;
    setSnowfallAway(false);
    document.body.classList.remove('ski-room');
}

export function focusSki(id: string) {
    selected = id;
}

export function skiRoomOpen(): boolean {
    return open;
}

const FOV = 46;
// (registered the first time the room opens: at start-up the camera's
// module may not be ready yet, as the modules load one another)
let registered = false;
let cameraLength = 1.7;
function register() {
    if (registered) return;
    registered = true;
    setMenuScenery(view);
}
function view(dt: number, menuOpen: boolean, position: pc.Vec3, target: pc.Vec3): number | null {
    if (!open || !root) return null;
    if (!menuOpen) { closeSkiRoom(); return null; }
    const index = Math.max(0, allSkis().findIndex(i => i.id === selected));
    const want = slotX(index);
    // (a smooth slide along the rack)
    const k = 1 - Math.exp(-6 * Math.min(dt, 0.1));
    cameraX += (want - cameraX) * k;
    // (longer skis: step back and look a little higher, so the whole pair shows)
    const length = allSkis()[index]?.ski?.length ?? 1.7;
    cameraLength += (length - cameraLength) * k;
    spotX += (want - spotX) * k;
    spot!.setLocalPosition(spotX, HEIGHT - 0.25, 1.9);
    spot!.lookAt(anchor.x + spotX, anchor.y + 1.05, anchor.z + RACK_Z);
    // The panel covers the left of the screen: look a little left of
    // the pair, so it stands in the open part on the right
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const distance = 1.5 + cameraLength * 0.65;
    const middle = 0.55 + cameraLength * 0.33;
    const shift = distance * 0.38 * Math.tan(FOV * Math.PI / 360) * aspect;
    position.set(anchor.x + cameraX + 0.15, anchor.y + middle + 0.18, anchor.z + RACK_Z + distance);
    target.set(anchor.x + cameraX - shift, anchor.y + middle, anchor.z + RACK_Z);
    return FOV;
}
