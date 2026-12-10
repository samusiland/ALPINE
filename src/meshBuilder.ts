import * as pc from 'playcanvas';

// --------------------------------------------------
// MESH BUILDER
//
// Combines many simple shapes (cylinders, cones) into ONE mesh with
// vertex colours. The graphics card can then draw the whole thing in a
// single go, which is much faster than hundreds of separate objects.
// --------------------------------------------------

export type RGB = [number, number, number];   // each 0–255

export class MeshBuilder {
    private positions: number[] = [];
    private normals: number[] = [];
    private colors: number[] = [];
    private indices: number[] = [];

    private addVertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: RGB) {
        this.positions.push(x, y, z);
        this.normals.push(nx, ny, nz);
        this.colors.push(color[0], color[1], color[2], 255);
        return this.positions.length / 3 - 1;
    }

    // A cylinder standing upright, with its base at (x, y, z)
    addCylinder(
        x: number, y: number, z: number,
        radius: number, height: number, sides: number,
        color: RGB, topColor: RGB = color
    ) {
        const first = this.positions.length / 3;

        for (let i = 0; i <= sides; i++) {
            const angle = (i / sides) * Math.PI * 2;
            const nx = Math.cos(angle);
            const nz = Math.sin(angle);

            this.addVertex(x + nx * radius, y, z + nz * radius, nx, 0, nz, color);
            this.addVertex(x + nx * radius, y + height, z + nz * radius, nx, 0, nz, topColor);
        }

        for (let i = 0; i < sides; i++) {
            const a = first + i * 2;
            this.indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
        }

        // Flat top cap
        const centre = this.addVertex(x, y + height, z, 0, 1, 0, topColor);
        const ringStart = this.positions.length / 3;

        for (let i = 0; i <= sides; i++) {
            const angle = (i / sides) * Math.PI * 2;
            this.addVertex(x + Math.cos(angle) * radius, y + height, z + Math.sin(angle) * radius, 0, 1, 0, topColor);
        }

        for (let i = 0; i < sides; i++) {
            this.indices.push(centre, ringStart + i + 1, ringStart + i);
        }
    }

    // A cone pointing up, with its base circle at height y
    addCone(
        x: number, y: number, z: number,
        radius: number, height: number, sides: number,
        baseColor: RGB, tipColor: RGB
    ) {
        const first = this.positions.length / 3;
        const slant = Math.hypot(radius, height);

        for (let i = 0; i <= sides; i++) {
            const angle = (i / sides) * Math.PI * 2;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);

            // Normal leans outwards and upwards (perpendicular to the cone surface)
            const nx = cos * height / slant;
            const ny = radius / slant;
            const nz = sin * height / slant;

            this.addVertex(x + cos * radius, y, z + sin * radius, nx, ny, nz, baseColor);
            this.addVertex(x, y + height, z, nx, ny, nz, tipColor);
        }

        for (let i = 0; i < sides; i++) {
            const a = first + i * 2;
            this.indices.push(a, a + 1, a + 2);
        }

        // Underside, so the cone looks solid from below
        const centre = this.addVertex(x, y, z, 0, -1, 0, baseColor);
        const ringStart = this.positions.length / 3;

        for (let i = 0; i <= sides; i++) {
            const angle = (i / sides) * Math.PI * 2;
            this.addVertex(x + Math.cos(angle) * radius, y, z + Math.sin(angle) * radius, 0, -1, 0, baseColor);
        }

        for (let i = 0; i < sides; i++) {
            this.indices.push(centre, ringStart + i, ringStart + i + 1);
        }
    }

    get vertexCount(): number {
        return this.positions.length / 3;
    }

    toMesh(device: pc.GraphicsDevice): pc.Mesh {
        const mesh = new pc.Mesh(device);
        mesh.setPositions(new Float32Array(this.positions));
        mesh.setNormals(new Float32Array(this.normals));
        mesh.setColors32(new Uint8Array(this.colors));
        mesh.setIndices(new Uint32Array(this.indices));
        mesh.update();
        return mesh;
    }
}
