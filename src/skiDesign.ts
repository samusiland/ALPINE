import * as pc from 'playcanvas';
import { app } from './engine';
import { career, profile, saveCareer } from './career';
import { ITEMS, equippedItem, onSkisChanged, type Item } from './equipment';
import { skiMaterial, carriedSkiMaterial } from './materials';
import { settings, saveSettings } from './settings';
import { setSkiShape } from './skier';

// --------------------------------------------------
// YOUR OWN SKI DESIGNS
//
// Every pair you have can be done up your way in the ski room: the top
// sheet's colour, a second colour for its pattern (a stripe down the
// middle, chevrons, a fade from tail to tip...) and what's written on it
// (the model's name, your own name, or nothing). The design is a
// picture printed on the top of the ski (skier.ts lays it flat, tail to
// tip), drawn here on a canvas. Each pair keeps its own design (saved
// with your career); a pair you haven't touched looks as it came from
// the factory (equipment.ts).
// --------------------------------------------------

export interface SkiDesign {
    base: string;
    accent: string;
    pattern: string;
    text: 'model' | 'name' | 'none';
}

export const PATTERNS: { id: string; label: string }[] = [
    { id: 'plain', label: 'PLAIN' },
    { id: 'stripe', label: 'STRIPE' },
    { id: 'twin', label: 'TWIN STRIPES' },
    { id: 'chevron', label: 'CHEVRONS' },
    { id: 'fade', label: 'FADE' },
    { id: 'tip', label: 'TIP & TAIL' },
    { id: 'split', label: 'SPLIT' },
    { id: 'wood', label: 'WOOD' }
];

export const SKI_COLOURS = [
    '#f2f2f2', '#c9ced6', '#5a5f66', '#151515',
    '#d91f0f', '#e0352a', '#f07c1e', '#f2b814', '#c9a227',
    '#2fbf6a', '#1f8a7a', '#2f6fe8', '#1d3f8f', '#8a2fb8', '#e0407a', '#9a6434'
];

export const TEXTS: { id: SkiDesign['text']; label: string }[] = [
    { id: 'model', label: 'MODEL NAME' },
    { id: 'name', label: 'YOUR NAME' },
    { id: 'none', label: 'NONE' }
];

function factory(item: Item): SkiDesign {
    const s = item.ski;
    return { base: s?.base ?? '#f2f2f2', accent: s?.accent ?? '#151515', pattern: s?.pattern ?? 'plain', text: 'model' };
}

function designs(): Record<string, SkiDesign> {
    return career.skiDesigns ?? (career.skiDesigns = {});
}

export function designOf(id: string): SkiDesign {
    const item = ITEMS.find(i => i.id === id);
    if (!item) return { base: '#f2f2f2', accent: '#151515', pattern: 'plain', text: 'model' };
    return { ...factory(item), ...designs()[id] };
}

export function setDesign(id: string, part: keyof SkiDesign | 'reset', value = '') {
    const item = ITEMS.find(i => i.id === id);
    if (!item) return;
    if (part === 'reset') delete designs()[id];
    else designs()[id] = { ...designOf(id), [part]: value } as SkiDesign;
    saveCareer();
    if (equippedItem('skis').id === id) applyEquippedSkis();
    for (const listener of designListeners) listener(id);
}

// (the ski room redraws a pair whose design changed)
const designListeners: ((id: string) => void)[] = [];
export function onDesignChanged(listener: (id: string) => void) {
    designListeners.push(listener);
}

// ---------- THE PICTURE ON THE TOP SHEET ----------
// 128 across, 1024 along; the top of the canvas is the tip
const ACROSS = 128, ALONG = 1024;
const textures = new Map<string, { key: string; texture: pc.Texture }>();

function brightness(hex: string): number {
    const c = new pc.Color().fromString(hex);
    return 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
}

function draw(item: Item, d: SkiDesign): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = ACROSS;
    canvas.height = ALONG;
    const g = canvas.getContext('2d')!;
    const W = ACROSS, H = ALONG;
    g.fillStyle = d.base;
    g.fillRect(0, 0, W, H);
    g.fillStyle = d.accent;
    g.strokeStyle = d.accent;
    switch (d.pattern) {
        case 'stripe':
            g.fillRect(W * 0.38, 0, W * 0.24, H);
            break;
        case 'twin':
            g.fillRect(W * 0.24, 0, W * 0.1, H);
            g.fillRect(W * 0.66, 0, W * 0.1, H);
            break;
        case 'chevron':
            // arrows pointing to the tip, up the front half
            g.lineWidth = 16;
            for (let y = H * 0.08; y < H * 0.5; y += 70) {
                g.beginPath();
                g.moveTo(-4, y + 46);
                g.lineTo(W / 2, y);
                g.lineTo(W + 4, y + 46);
                g.stroke();
            }
            break;
        case 'fade': {
            const grad = g.createLinearGradient(0, H, 0, 0);
            grad.addColorStop(0.15, d.base);
            grad.addColorStop(0.85, d.accent);
            g.fillStyle = grad;
            g.fillRect(0, 0, W, H);
            break;
        }
        case 'tip':
            g.fillRect(0, 0, W, H * 0.2);
            g.fillRect(0, H * 0.92, W, H * 0.08);
            // a thin line where the colours meet
            g.fillStyle = d.base;
            g.fillRect(0, H * 0.2 + 10, W, 6);
            break;
        case 'split':
            // the front half the second colour, cut on a slant
            g.beginPath();
            g.moveTo(0, 0); g.lineTo(W, 0); g.lineTo(W, H * 0.42); g.lineTo(0, H * 0.58);
            g.closePath();
            g.fill();
            break;
        case 'wood': {
            // grain running down the ski, darker lines wandering a little
            g.globalAlpha = 0.5;
            g.lineWidth = 2;
            for (let i = 0; i < 26; i++) {
                const x0 = (i + 0.5) * W / 26;
                g.beginPath();
                for (let y = 0; y <= H; y += 32) {
                    const x = x0 + Math.sin(y * 0.011 + i * 1.7) * 3 + Math.sin(y * 0.003 + i) * 4;
                    if (y === 0) g.moveTo(x, y); else g.lineTo(x, y);
                }
                g.stroke();
            }
            g.globalAlpha = 1;
            break;
        }
    }
    // The tip protector: a thin dark cap at the very front
    g.fillStyle = '#1a1a1c';
    g.fillRect(0, 0, W, H * 0.018);

    // The writing, along the ski (read from the side, tail to tip)
    const words = d.text === 'none' ? '' : d.text === 'name' ? (profile().name.trim() || 'YOUR NAME') : item.name;
    if (words) {
        g.save();
        // the name on the front half, between the tip and the boot
        g.translate(W / 2, H * 0.26);
        g.rotate(-Math.PI / 2);
        // light writing on dark skis, dark on light (judged where it sits)
        const under = d.pattern === 'stripe' ? d.accent : d.base;
        g.fillStyle = brightness(under) > 0.55 ? '#141414' : '#f4f4f4';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        let size = 58;
        g.font = `900 ${size}px "Helvetica Neue", Arial, sans-serif`;
        const text = words.toUpperCase();
        while (g.measureText(text).width > H * 0.26 && size > 24) {
            size -= 2;
            g.font = `900 ${size}px "Helvetica Neue", Arial, sans-serif`;
        }
        g.fillText(text, 0, 0);
        // the maker, small, behind the boot
        if (d.text === 'model') {
            g.font = `700 26px "Helvetica Neue", Arial, sans-serif`;
            g.fillText(item.maker.toUpperCase(), -H * 0.55, 0);
        }
        g.restore();
    }
    return canvas;
}

export function skiTexture(item: Item): pc.Texture {
    const d = designOf(item.id);
    const key = JSON.stringify(d) + (d.text === 'name' ? profile().name : '');
    const known = textures.get(item.id);
    if (known && known.key === key) return known.texture;
    const texture = new pc.Texture(app.graphicsDevice, {
        name: `Ski design ${item.id}`, format: pc.PIXELFORMAT_RGBA8, mipmaps: true, anisotropy: 8,
        minFilter: pc.FILTER_LINEAR_MIPMAP_LINEAR, magFilter: pc.FILTER_LINEAR,
        addressU: pc.ADDRESS_CLAMP_TO_EDGE, addressV: pc.ADDRESS_CLAMP_TO_EDGE
    });
    texture.setSource(draw(item, d));
    known?.texture.destroy();
    textures.set(item.id, { key, texture });
    return texture;
}

// ---------- THE SKIS ON YOUR FEET ----------
export function applyEquippedSkis() {
    const item = equippedItem('skis');
    const d = designOf(item.id);
    skiMaterial.diffuse = new pc.Color(1, 1, 1);
    skiMaterial.diffuseMap = skiTexture(item);
    skiMaterial.update();
    carriedSkiMaterial.diffuse = new pc.Color().fromString(d.base);
    carriedSkiMaterial.update();
    if (item.ski) setSkiShape(item.ski.length, item.ski.waist);
    // (your home's ski rack and the podium show "your skis" in this colour)
    if (settings.outfit.skis !== d.base) {
        settings.outfit.skis = d.base;
        saveSettings();
    }
}

onSkisChanged(applyEquippedSkis);
