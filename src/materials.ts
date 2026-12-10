import * as pc from 'playcanvas';
import { app } from './engine';

// --------------------------------------------------
// MATERIALS
// All colours and surfaces used in the game.
// --------------------------------------------------

export function makeMaterial(
    color: pc.Color,
    shininess: number = 30
): pc.StandardMaterial {
    const material = new pc.StandardMaterial();

    material.diffuse = color;
    material.specular = new pc.Color(0.2, 0.2, 0.2);
    material.shininess = shininess;

    material.update();

    return material;
}

// Draws the snow texture (with groomer lines) on an invisible canvas
function createSnowTexture(): pc.Texture {
    const size = 512;

    const textureCanvas = document.createElement('canvas');
    textureCanvas.width = size;
    textureCanvas.height = size;

    const ctx = textureCanvas.getContext('2d')!;

    // Base snow colour
    ctx.fillStyle = '#eaf2fa';
    ctx.fillRect(0, 0, size, size);

    // Subtle parallel groomer lines
    // Vertical lines in texture space = downhill direction
    for (let x = 0; x < size; x += 8) {
        // Soft shadow on one side of each ridge
        ctx.fillStyle = 'rgba(115, 145, 175, 0.09)';
        ctx.fillRect(x, 0, 2, size);

        // Small highlight on the opposite side
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.fillRect(x + 2, 0, 2, size);
    }

    const texture = new pc.Texture(app.graphicsDevice, {
        width: size,
        height: size,
        format: pc.PIXELFORMAT_R8_G8_B8_A8,
        mipmaps: true,
        addressU: pc.ADDRESS_REPEAT,
        addressV: pc.ADDRESS_REPEAT
    });

    texture.setSource(textureCanvas);

    texture.minFilter = pc.FILTER_LINEAR_MIPMAP_LINEAR;
    texture.magFilter = pc.FILTER_LINEAR;
    texture.anisotropy = 8;

    texture.upload();

    return texture;
}

// Untouched powder snow: soft, uneven speckles (no groomer lines)
function createPowderTexture(): pc.Texture {
    const size = 256;

    const textureCanvas = document.createElement('canvas');
    textureCanvas.width = size;
    textureCanvas.height = size;

    const ctx = textureCanvas.getContext('2d')!;

    ctx.fillStyle = '#eef4fa';
    ctx.fillRect(0, 0, size, size);

    // Soft blotches (wind-blown snow)
    for (let i = 0; i < 260; i++) {
        const shade = Math.random() > 0.5 ? '255, 255, 255' : '150, 175, 205';
        ctx.fillStyle = `rgba(${shade}, ${0.04 + Math.random() * 0.06})`;
        ctx.beginPath();
        ctx.arc(Math.random() * size, Math.random() * size, 4 + Math.random() * 18, 0, Math.PI * 2);
        ctx.fill();
    }

    // Fine grain
    for (let i = 0; i < 3000; i++) {
        ctx.fillStyle = `rgba(130, 155, 185, ${Math.random() * 0.08})`;
        ctx.fillRect(Math.random() * size, Math.random() * size, 1, 1);
    }

    const texture = new pc.Texture(app.graphicsDevice, {
        width: size,
        height: size,
        format: pc.PIXELFORMAT_R8_G8_B8_A8,
        mipmaps: true,
        addressU: pc.ADDRESS_REPEAT,
        addressV: pc.ADDRESS_REPEAT
    });

    texture.setSource(textureCanvas);
    texture.minFilter = pc.FILTER_LINEAR_MIPMAP_LINEAR;
    texture.magFilter = pc.FILTER_LINEAR;
    texture.anisotropy = 8;
    texture.upload();

    return texture;
}

// Groomed piste snow. Vertex colours tint steep areas as rock.
export const snowMaterial = makeMaterial(new pc.Color(0.88, 0.93, 0.98));
snowMaterial.diffuseMap = createSnowTexture();
snowMaterial.diffuseMapTiling.set(1, 1);
snowMaterial.diffuseVertexColor = true;
snowMaterial.useLighting = true;
snowMaterial.update();

// The natural mountain around the piste
export const mountainMaterial = makeMaterial(new pc.Color(0.88, 0.93, 0.98), 15);
mountainMaterial.diffuseMap = createPowderTexture();
mountainMaterial.diffuseVertexColor = true;
mountainMaterial.update();

// Trees and poles: colours come from the model's vertex colours
export const vertexColorMaterial = makeMaterial(new pc.Color(1, 1, 1), 10);
vertexColorMaterial.diffuseVertexColor = true;
vertexColorMaterial.update();

// Subtle compressed snow left by skis
export const trackMaterial = makeMaterial(new pc.Color(0.73, 0.82, 0.91), 8);

export const snowParticleMaterial = makeMaterial(new pc.Color(0.92, 0.97, 1.0), 5);

// Ski bindings
export const trunkMaterial = makeMaterial(new pc.Color(0.28, 0.17, 0.10));


// Chairlift
export const liftMetalMaterial = makeMaterial(new pc.Color(0.18, 0.20, 0.23), 35);
export const liftCableMaterial = makeMaterial(new pc.Color(0.08, 0.08, 0.08), 15);
export const chairMaterial = makeMaterial(new pc.Color(0.85, 0.12, 0.08), 30);

// Skier
export const jacketMaterial = makeMaterial(new pc.Color(0.85, 0.12, 0.06));
export const pantsMaterial = makeMaterial(new pc.Color(0.08, 0.12, 0.19));
export const helmetMaterial = makeMaterial(new pc.Color(0.08, 0.12, 0.16), 0.1);
export const goggleMaterial = makeMaterial(new pc.Color(0.05, 0.35, 0.55), 80);
export const detailMaterial = makeMaterial(new pc.Color(0.08, 0.09, 0.12), 25);
export const skiMaterial = makeMaterial(new pc.Color(0.95, 0.72, 0.08), 0.1);
