import * as pc from 'playcanvas';
import { app } from '../engine';
import { jacketMaterial } from '../materials';
import type { MeshBuilder, RGB } from '../meshBuilder';
import { BONES, bindOf, bonesOf, buildBody, solve, standing, type Dress, type Pose } from './figure.ts';

// --------------------------------------------------
// PEOPLE THAT MOVE
// A Body is somebody in the world. Near the camera their joints really
// bend (the graphics card moves the cloth, as it does yours); further
// away they are one still shape. Everybody dressed the same shares the
// same shapes.
// --------------------------------------------------

// One material for everybody: colours and shine come with the shapes, and
// the clothes have the same folds and wrinkles as yours
export const peopleMaterial = new pc.StandardMaterial();
peopleMaterial.diffuseVertexColor = true;
peopleMaterial.useMetalness = true;
peopleMaterial.metalness = 0;
peopleMaterial.gloss = 1;
peopleMaterial.glossVertexColor = true;
peopleMaterial.glossVertexColorChannel = 'a';
peopleMaterial.normalMap = jacketMaterial.normalMap;
peopleMaterial.normalMapTiling = new pc.Vec2(1.25, 1.25);
peopleMaterial.bumpiness = 0.9;
peopleMaterial.normalDetailMap = jacketMaterial.normalDetailMap;
peopleMaterial.normalDetailMapTiling = new pc.Vec2(16, 16);
peopleMaterial.normalDetailMapBumpiness = 0.45;
peopleMaterial.useSheen = true;
peopleMaterial.sheen = new pc.Color(0.12, 0.12, 0.12);
peopleMaterial.sheenGloss = 0.35;
peopleMaterial.update();

const NEAR = 11, MIDDLE = 48;                   // metres: how far each of the finer shapes goes
const FINE = 0.6, COARSE = 0.3, FAR = 0.16;     // how fine they are (figure.ts)

// The bones, straight into the graphics card's list (no joints in the
// scene: there are many people)
class Bones extends pc.SkinInstance {
    private fresh = true;
    updateMatrices() { /* (they're ready: see pose) */ }
    updateMatrixPalette() {
        if (!this.fresh) return;
        this.fresh = false;
        this.uploadBones(app.graphicsDevice);
    }
    pose(p: Pose) {
        const m = (this as unknown as { matrixPalette: Float32Array }).matrixPalette;
        solve(p, (bone, at, f) => {
            const b = bindOf(bone), o = bone * 12;
            for (let r = 0; r < 3; r++) {
                m[o + r * 4] = f.x[r]; m[o + r * 4 + 1] = f.y[r]; m[o + r * 4 + 2] = f.z[r];
                m[o + r * 4 + 3] = at[r] - f.x[r] * b[0] - f.y[r] * b[1] - f.z[r] * b[2];
            }
        });
        this.fresh = true;
    }
}

let skin: pc.Skin | null = null;
function sharedSkin(): pc.Skin {
    skin ??= new pc.Skin(app.graphicsDevice, Array.from({ length: BONES }, () => new pc.Mat4()), Array.from({ length: BONES }, (_, i) => `b${i}`));
    return skin;
}

// ---------- the shapes, made when first needed ----------
const shapes = new Map<string, pc.Mesh>();
const keys = new WeakMap<Dress, string>();
let dresses = 0;
const keyOf = (d: Dress) => { let k = keys.get(d); if (!k) keys.set(d, k = `d${dresses++}`); return k; };

function shape(key: string, make: () => pc.Mesh): pc.Mesh {
    let mesh = shapes.get(key);
    if (!mesh) {
        mesh = make();
        mesh.incRefCount();             // (shared: it stays when somebody leaves)
        shapes.set(key, mesh);
    }
    return mesh;
}
const bending = (d: Dress, q: number) => shape(`${keyOf(d)}/${q}`, () => buildBody(d, q).toMesh(app.graphicsDevice));
// Somebody in a fixed pose (`name` says which)
let last: { dress: Dress; body: MeshBuilder } | null = null;     // (often several poses of the same one)
export const still = (d: Dress, name: string, pose: () => Pose) => shape(`${keyOf(d)}/${name}`, () => {
    if (last?.dress !== d) last = { dress: d, body: buildBody(d, FAR) };
    return last.body.posed(bonesOf(pose())).toMesh(app.graphicsDevice);
});
// A movement that goes round and round, as `count` still shapes to flip
// through (far away: `at` is 0..1 of the way round)
export const flipbook = (d: Dress, name: string, count: number, pose: (at: number) => Pose) =>
    Array.from({ length: count }, (_, k) => still(d, `${name}${k}of${count}`, () => pose(k / count)));

const BOUNDS = new pc.BoundingBox(new pc.Vec3(0, 0.9, 0), new pc.Vec3(1.5, 1.6, 1.5));

export class Body {
    readonly entity = new pc.Entity('person');
    pose: Pose = standing();
    private readonly dress: Dress;
    private readonly far: pc.MeshInstance;
    private near: pc.MeshInstance | null = null;
    private bones: Bones | null = null;
    private readonly material: pc.Material;
    private level = -1;
    private readonly shadows: boolean;

    // `rest`: the pose they're in when far away (its name, and how to make it)
    constructor(dress: Dress, rest: { name: string; pose: () => Pose }, material: pc.Material = peopleMaterial) {
        this.dress = dress;
        this.material = material;
        this.shadows = material === peopleMaterial;      // (a ghost has none)
        this.far = new pc.MeshInstance(still(dress, rest.name, rest.pose), material);
        this.entity.addComponent('render', { meshInstances: [this.far], castShadows: this.shadows, receiveShadows: this.shadows });
    }

    // Another still shape for far away
    rest(name: string, pose: () => Pose) {
        const mesh = still(this.dress, name, pose);
        if (this.far.mesh !== mesh) this.far.mesh = mesh;
    }

    // ...or a page of a flipbook
    turnTo(mesh: pc.Mesh) {
        if (this.far.mesh !== mesh) this.far.mesh = mesh;
    }

    // How finely they're needed, `distance` metres from the camera. True:
    // near enough to move: set `pose`, then call show()
    detail(distance: number): boolean {
        // (a little give, so nobody flickers between two)
        const give = 1.12;
        let level = distance < NEAR ? 2 : distance < MIDDLE ? 1 : 0;
        if (level < this.level && distance < (this.level === 2 ? NEAR : MIDDLE) * give) level = this.level;
        if (level !== this.level) {
            this.level = level;
            if (level) {
                const mesh = bending(this.dress, level === 2 ? FINE : COARSE);
                if (!this.near) {
                    this.bones = new Bones(sharedSkin());
                    this.near = new pc.MeshInstance(mesh, this.material);
                    this.near.skinInstance = this.bones;
                    const moving = new pc.Entity('moving');
                    moving.addComponent('render', { meshInstances: [this.near], castShadows: this.shadows, receiveShadows: this.shadows });
                    this.near.setCustomAabb(BOUNDS);        // (after adding it: that clears it)
                    this.entity.addChild(moving);
                } else this.near.mesh = mesh;
            }
            this.far.visible = !level;
            if (this.near) { this.near.visible = !!level; this.near.castShadow = this.shadows && !!level; }
        }
        this.far.castShadow = this.shadows && !level && distance < 110;       // (further off nobody sees it)
        return level > 0;
    }

    // Gone for good (the shapes are shared: they stay)
    free() {
        this.bones?.destroy();
        if (this.near) this.near.skinInstance = null as unknown as pc.SkinInstance;
    }

    show() {
        this.bones?.pose(this.pose);
    }
}

export type { Dress, Pose, RGB };
