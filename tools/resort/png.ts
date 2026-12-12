import { inflateSync, deflateSync } from 'node:zlib';

// --------------------------------------------------
// Minimal PNG reading/writing for the resort baker (Node has no image
// library built in). Handles 8-bit RGB / RGBA, which is what map tiles use.
// --------------------------------------------------

export function decodePng(file: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    let offset = 8;     // after the PNG signature
    let width = 0, height = 0, colorType = 0, bitDepth = 0, interlace = 0;
    const data: Uint8Array[] = [];
    let palette: Uint8Array | null = null;

    while (offset < file.length) {
        const length = view.getUint32(offset);
        const type = String.fromCharCode(...file.subarray(offset + 4, offset + 8));
        const chunk = file.subarray(offset + 8, offset + 8 + length);
        if (type === 'IHDR') {
            width = view.getUint32(offset + 8);
            height = view.getUint32(offset + 12);
            bitDepth = chunk[8];
            colorType = chunk[9];
            interlace = chunk[12];
        } else if (type === 'PLTE') {
            palette = chunk;
        } else if (type === 'IDAT') {
            data.push(chunk);
        } else if (type === 'IEND') break;
        offset += 12 + length;
    }
    if (bitDepth !== 8 || interlace !== 0) throw new Error(`unsupported PNG (depth ${bitDepth}, interlace ${interlace})`);

    const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 0 ? 1 : 0;
    if (!channels) throw new Error(`unsupported PNG colour type ${colorType}`);

    const raw = inflateSync(Buffer.concat(data));
    const stride = width * channels;
    const pixels = new Uint8Array(height * stride);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        const out = pixels.subarray(y * stride, (y + 1) * stride);
        const previous = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
        for (let x = 0; x < stride; x++) {
            const left = x >= channels ? out[x - channels] : 0;
            const up = previous ? previous[x] : 0;
            const upLeft = previous && x >= channels ? previous[x - channels] : 0;
            let value = line[x];
            if (filter === 1) value += left;
            else if (filter === 2) value += up;
            else if (filter === 3) value += (left + up) >> 1;
            else if (filter === 4) {
                const p = left + up - upLeft;
                const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
                value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
            }
            out[x] = value & 255;
        }
    }

    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
        if (colorType === 6) rgba.set(pixels.subarray(i * 4, i * 4 + 4), i * 4);
        else if (colorType === 2) { rgba.set(pixels.subarray(i * 3, i * 3 + 3), i * 4); rgba[i * 4 + 3] = 255; }
        else if (colorType === 3 && palette) { rgba.set(palette.subarray(pixels[i] * 3, pixels[i] * 3 + 3), i * 4); rgba[i * 4 + 3] = 255; }
        else { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = pixels[i]; rgba[i * 4 + 3] = 255; }
    }
    return { width, height, rgba };
}

// Writes an RGB picture (for preview images)
export function encodePng(width: number, height: number, rgb: Uint8Array): Uint8Array {
    const raw = new Uint8Array(height * (width * 3 + 1));
    for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);

    const crcTable = new Uint32Array(256).map((_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const crc = (bytes: Uint8Array) => {
        let c = 0xffffffff;
        for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, body: Uint8Array) => {
        const out = new Uint8Array(12 + body.length);
        const view = new DataView(out.buffer);
        view.setUint32(0, body.length);
        out.set([...type].map(ch => ch.charCodeAt(0)), 4);
        out.set(body, 8);
        view.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
        return out;
    };
    const header = new Uint8Array(13);
    const hv = new DataView(header.buffer);
    hv.setUint32(0, width);
    hv.setUint32(4, height);
    header.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', header),
        chunk('IDAT', deflateSync(raw)),
        chunk('IEND', new Uint8Array(0))
    ]);
}
