import * as pc from 'playcanvas';
import { app } from './engine';

// Textures painted in code for the lift areas (used by the classic
// mountain's lift and by the real resorts' lifts)

// ---------- PAINTED TEXTURES ----------

export function canvasTexture(canvas: HTMLCanvasElement, name: string, srgb: boolean): pc.Texture {
    const texture = new pc.Texture(app.graphicsDevice, {
        name,
        format: srgb ? pc.PIXELFORMAT_SRGBA8 : pc.PIXELFORMAT_RGBA8,
        mipmaps: true,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR,
        magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_REPEAT,
        addressV: pc.ADDRESS_REPEAT,
        anisotropy: 8
    });
    texture.setSource(canvas);
    return texture;
}

// Orange diamond-mesh safety net with a solid band along the top
export function createNetTexture(): pc.Texture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.strokeStyle = 'rgb(240, 100, 24)';
    ctx.lineWidth = 5;
    const cell = size / 4;
    for (let i = -4; i <= 8; i++) {
        ctx.beginPath(); ctx.moveTo(i * cell, 0); ctx.lineTo(i * cell + size, size); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(i * cell, size); ctx.lineTo(i * cell + size, 0); ctx.stroke();
    }
    // Top band and bottom rope
    ctx.fillStyle = 'rgb(240, 100, 24)';
    ctx.fillRect(0, 0, size, 14);
    ctx.fillRect(0, size - 6, size, 6);
    return canvasTexture(canvas, 'Safety Net', true);
}

// Ribbed black rubber for the conveyor belt
export function createBeltTexture(): pc.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgb(30, 31, 34)';
    ctx.fillRect(0, 0, 64, 64);
    for (let y = 0; y < 64; y += 8) {
        ctx.fillStyle = 'rgb(62, 64, 68)';
        ctx.fillRect(0, y, 64, 3);
    }
    return canvasTexture(canvas, 'Conveyor Belt', true);
}

