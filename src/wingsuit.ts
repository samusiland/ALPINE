import * as pc from 'playcanvas';
import { app } from './engine';
import { player } from './player';
import { bodyPoint, backDirection } from './skier';
import { jacketMaterial } from './materials';

// --------------------------------------------------
// THE WINGSUIT (what you see; wingsuitFlight.ts does the flying)
//
// Three fabric wings, sewn onto the suit:
//   - an arm wing on each side, from the wrist along the arm to the
//     armpit and down the body to the hip; its back edge curves in
//   - a leg wing between the legs, from the crotch down to the ankles
// Air rams in through intakes and inflates them, so in flight they
// billow out towards the back; they fold away when the arms come in.
// They're one mesh, reshaped every frame from where the joints are.
// --------------------------------------------------

const N = 8;                    // grid steps across each wing
const BILLOW = 0.07;            // metres the fabric puffs out in flight
const TRAILING_CURVE = 0.22;    // how far the back edges curve in (share)

const v = () => new pc.Vec3();
const wrist = [v(), v()], shoulder = [v(), v()], hip = [v(), v()], knee = [v(), v()], ankle = [v(), v()];
const back = v(), tmp = v(), a = v(), b = v(), crotch = v();

class Suit {
    private readonly mesh: pc.Mesh;
    private readonly entity: pc.Entity;
    private readonly material: pc.StandardMaterial;
    private readonly positions: number[] = [];
    private readonly count: number;

    constructor() {
        // three (N+1)×(N+1) grids
        const indices: number[] = [];
        for (let w = 0; w < 3; w++) {
            const base = w * (N + 1) * (N + 1);
            for (let i = 0; i < N; i++) {
                for (let j = 0; j < N; j++) {
                    const at = (r: number, c: number) => base + r * (N + 1) + c;
                    indices.push(at(i, j), at(i + 1, j), at(i, j + 1));
                    indices.push(at(i, j + 1), at(i + 1, j), at(i + 1, j + 1));
                }
            }
        }
        this.count = 3 * (N + 1) * (N + 1);
        for (let i = 0; i < this.count * 3; i++) this.positions.push(0);

        this.mesh = new pc.Mesh(app.graphicsDevice);
        this.mesh.clear(true, false);
        this.mesh.setPositions(this.positions);
        this.mesh.setNormals(this.positions.map((_, i) => (i % 3 === 1 ? 1 : 0)));
        this.mesh.setIndices(indices);
        this.mesh.update();

        // Suit fabric: a matte nylon in the jacket's colour, a shade darker
        this.material = new pc.StandardMaterial();
        this.material.diffuse = new pc.Color(0.3, 0.3, 0.3);
        this.material.specular = new pc.Color(0.12, 0.12, 0.12);
        this.material.gloss = 0.4;
        this.material.cull = pc.CULLFACE_NONE;
        this.material.twoSidedLighting = true;
        this.material.update();

        this.entity = new pc.Entity('Wingsuit');
        this.entity.addComponent('render', {
            meshInstances: [new pc.MeshInstance(this.mesh, this.material)],
            castShadows: true
        });
        this.entity.enabled = false;
        app.root.addChild(this.entity);
    }

    update(time: number) {
        const open = player.wingsuit ? player.suitOpen : 0;
        const visible = open > 0.02;
        if (this.entity.enabled !== visible) this.entity.enabled = visible;
        if (!visible) return;

        // the jacket's colour (it changes with the outfit)
        const c = jacketMaterial.diffuse;
        if (Math.abs(this.material.diffuse.r - c.r * 0.7) > 0.002 || Math.abs(this.material.diffuse.g - c.g * 0.7) > 0.002 || Math.abs(this.material.diffuse.b - c.b * 0.7) > 0.002) {
            this.material.diffuse.set(c.r * 0.7, c.g * 0.7, c.b * 0.7);
            this.material.update();
        }

        for (const [k, side] of [[0, 1], [1, -1]]) {
            bodyPoint('wrist', side, wrist[k]);
            bodyPoint('shoulder', side, shoulder[k]);
            bodyPoint('hip', side, hip[k]);
            bodyPoint('knee', side, knee[k]);
            bodyPoint('ankle', side, ankle[k]);
        }
        backDirection(back);
        crotch.lerp(hip[0], hip[1], 0.5);
        // (the air ripples the fabric a little at speed)
        const flutter = 0.012 * Math.min(1, player.speed / 40);
        const billow = BILLOW * open;
        const P = this.positions;
        let n = 0;
        const put = (p: pc.Vec3, puff: number, ripple: number) => {
            P[n++] = p.x + back.x * puff + back.x * ripple;
            P[n++] = p.y + back.y * puff + back.y * ripple;
            P[n++] = p.z + back.z * puff + back.z * ripple;
        };

        // Arm wings: rows from the arm (wrist → armpit) to the body side
        // (wrist → hip); the back edge (wrist → hip) curves in
        for (let k = 0; k < 2; k++) {
            for (let i = 0; i <= N; i++) {
                const t = i / N;                         // 0 at the wrist .. 1 at the body
                for (let j = 0; j <= N; j++) {
                    const s = j / N;                     // 0 along the arm .. 1 along the back edge
                    a.lerp(wrist[k], shoulder[k], t);    // on the arm
                    b.lerp(wrist[k], hip[k], t);         // on the back edge
                    // (the back edge pulled in towards the armpit)
                    tmp.lerp(b, shoulder[k], TRAILING_CURVE * Math.sin(Math.PI * t));
                    a.lerp(a, tmp, s);
                    const puff = billow * Math.sin(Math.PI * s) * Math.sin(Math.PI * t) * 1.3;
                    put(a, puff, flutter * Math.sin(time * 37 + i * 1.3 + j * 0.7 + k) * s);
                }
            }
        }

        // Leg wing: rows from the crotch down to the ankles, across from
        // the left leg to the right; the bottom edge curves up
        for (let i = 0; i <= N; i++) {
            const t = i / N;
            const left = t < 0.5 ? a.lerp(crotch, knee[0], t * 2) : a.lerp(knee[0], ankle[0], t * 2 - 1);
            const right = t < 0.5 ? b.lerp(crotch, knee[1], t * 2) : b.lerp(knee[1], ankle[1], t * 2 - 1);
            const l = left.clone(), r = right.clone();
            for (let j = 0; j <= N; j++) {
                const s = j / N;
                tmp.lerp(l, r, s);
                // (the bottom edge: the middle pulled up towards the knees)
                const up = t > 0.6 ? (t - 0.6) / 0.4 * 0.3 * Math.sin(Math.PI * s) : 0;
                if (up > 0) tmp.lerp(tmp, crotch, up * 0.5);
                const puff = billow * Math.sin(Math.PI * s) * Math.sin(Math.PI * Math.min(1, t * 1.15));
                put(tmp, puff, flutter * Math.sin(time * 41 + i * 0.9 + j * 1.1) * Math.sin(Math.PI * s));
            }
        }

        this.mesh.setPositions(P);
        this.mesh.setNormals(this.normals());
        this.mesh.update();
    }

    // Smooth normals from the grids
    private normalsOut: number[] = [];
    private normals(): number[] {
        const P = this.positions, out = this.normalsOut;
        out.length = P.length;
        for (let w = 0; w < 3; w++) {
            const base = w * (N + 1) * (N + 1);
            for (let i = 0; i <= N; i++) {
                for (let j = 0; j <= N; j++) {
                    const at = (r: number, c: number) => (base + Math.max(0, Math.min(N, r)) * (N + 1) + Math.max(0, Math.min(N, c))) * 3;
                    const i0 = at(i - 1, j), i1 = at(i + 1, j), j0 = at(i, j - 1), j1 = at(i, j + 1);
                    const ux = P[i1] - P[i0], uy = P[i1 + 1] - P[i0 + 1], uz = P[i1 + 2] - P[i0 + 2];
                    const vx = P[j1] - P[j0], vy = P[j1 + 1] - P[j0 + 1], vz = P[j1 + 2] - P[j0 + 2];
                    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
                    const len = Math.hypot(nx, ny, nz) || 1;
                    nx /= len; ny /= len; nz /= len;
                    const o = at(i, j);
                    out[o] = nx; out[o + 1] = ny; out[o + 2] = nz;
                }
            }
        }
        return out;
    }
}

let suit: Suit | null = null;
let time = 0;

// Called every frame after the skier has been posed
export function updateWingsuit(dt: number) {
    time += dt;
    suit ??= new Suit();
    suit.update(time);
}
