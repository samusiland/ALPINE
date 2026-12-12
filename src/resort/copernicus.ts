// --------------------------------------------------
// COPERNICUS ELEVATION (30 m, the whole world)
//
// The European Space Agency's "Copernicus DEM" measured the height of
// the whole Earth from the TanDEM-X radar satellites. It is free, has no
// holes, and is far better in steep mountains than older data.
//
// It comes as one GeoTIFF picture per 1° x 1° square, each pixel a
// height (32-bit float). The files are "cloud optimised": cut into
// 1024 x 1024 blocks, so only the blocks we need are downloaded.
// --------------------------------------------------

export const COPERNICUS_URL = 'https://copernicus-dem-30m.s3.amazonaws.com';

// Reads `length` bytes from `offset` of a file (an HTTP "range" request)
export type RangeReader = (url: string, offset: number, length: number) => Promise<Uint8Array>;
// Unzips "deflate" data
export type Inflate = (data: Uint8Array) => Promise<Uint8Array>;

interface TiffInfo {
    width: number;
    height: number;
    tileWidth: number;
    tileHeight: number;
    offsets: number[];
    counts: number[];
    predictor: number;
    // longitude/latitude of pixel (0, 0)'s centre and the step per pixel
    lon0: number;
    lat0: number;
    stepLon: number;
    stepLat: number;
}

function fileName(lat: number, lon: number): string {
    const ns = lat >= 0 ? 'N' : 'S', ew = lon >= 0 ? 'E' : 'W';
    const la = String(Math.abs(lat)).padStart(2, '0'), lo = String(Math.abs(lon)).padStart(3, '0');
    const name = `Copernicus_DSM_COG_10_${ns}${la}_00_${ew}${lo}_00_DEM`;
    return `${COPERNICUS_URL}/${name}/${name}.tif`;
}

async function readHeader(url: string, read: RangeReader): Promise<TiffInfo> {
    const head = await read(url, 0, 65536);
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const little = head[0] === 0x49;
    const u16 = (o: number) => view.getUint16(o, little);
    const u32 = (o: number) => view.getUint32(o, little);
    const f64 = (o: number) => view.getFloat64(o, little);
    const size: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8, 16: 8 };

    const ifd = u32(4);
    const tags = new Map<number, number[]>();
    for (let i = 0; i < u16(ifd); i++) {
        const entry = ifd + 2 + i * 12;
        const tag = u16(entry), type = u16(entry + 2), count = u32(entry + 4);
        const bytes = (size[type] ?? 1) * count;
        const at = bytes <= 4 ? entry + 8 : u32(entry + 8);
        const values: number[] = [];
        for (let k = 0; k < count; k++) {
            const o = at + k * (size[type] ?? 1);
            values.push(type === 3 ? u16(o) : type === 4 ? u32(o) : type === 12 ? f64(o) : view.getUint8(o));
        }
        tags.set(tag, values);
    }
    const one = (tag: number) => tags.get(tag)?.[0] ?? 0;
    if (one(259) !== 8 || one(258) !== 32) throw new Error('unexpected elevation file format');

    const [scaleX, scaleY] = tags.get(33550)!;
    const tie = tags.get(33922)!;     // pixel (i, j) -> (lon, lat)
    // GeoKey 1025: 1 = the tie point is a pixel's corner, 2 = its centre
    const keys = tags.get(34735) ?? [];
    let pixelIsPoint = false;
    for (let k = 4; k + 3 < keys.length; k += 4) if (keys[k] === 1025) pixelIsPoint = keys[k + 3] === 2;
    const half = pixelIsPoint ? 0 : 0.5;

    return {
        width: one(256), height: one(257), tileWidth: one(322), tileHeight: one(323),
        offsets: tags.get(324)!, counts: tags.get(325)!, predictor: one(317),
        lon0: tie[3] + (half - tie[0]) * scaleX,
        lat0: tie[4] - (half - tie[1]) * scaleY,
        stepLon: scaleX,
        stepLat: scaleY
    };
}

// Undo the "floating point predictor": each row was stored as byte
// planes (all first bytes, then all second bytes...) and as differences
function decodeTile(raw: Uint8Array, info: TiffInfo): Float32Array {
    const w = info.tileWidth, h = info.tileHeight;
    const out = new Float32Array(w * h);
    if (info.predictor === 3) {
        const bytes = new Uint8Array(4);
        const asFloat = new DataView(bytes.buffer);
        for (let row = 0; row < h; row++) {
            const line = raw.subarray(row * w * 4, (row + 1) * w * 4);
            for (let i = 1; i < line.length; i++) line[i] = (line[i] + line[i - 1]) & 255;
            for (let i = 0; i < w; i++) {
                bytes[0] = line[i]; bytes[1] = line[w + i]; bytes[2] = line[2 * w + i]; bytes[3] = line[3 * w + i];
                out[row * w + i] = asFloat.getFloat32(0, false);
            }
        }
    } else {
        const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        for (let i = 0; i < w * h; i++) out[i] = view.getFloat32(i * 4, true);
    }
    return out;
}

// Loads every block covering a longitude/latitude box and returns a
// function giving the (smoothly interpolated) height anywhere inside it
export async function loadCopernicus(box: { south: number; west: number; north: number; east: number },
    read: RangeReader, inflate: Inflate,
    progress?: (done: number, total: number) => void): Promise<(lon: number, lat: number) => number> {

    interface Block { info: TiffInfo; tx: number; ty: number; data: Float32Array | null }
    const blocks = new Map<string, Block>();
    const files = new Map<string, TiffInfo>();
    const margin = 4 / 3600;

    // Which 1° files...
    const jobs: { key: string; url: string; info: TiffInfo; tx: number; ty: number }[] = [];
    for (let lat = Math.floor(box.south - margin); lat <= Math.floor(box.north + margin); lat++) {
        for (let lon = Math.floor(box.west - margin); lon <= Math.floor(box.east + margin); lon++) {
            const url = fileName(lat, lon);
            const info = await readHeader(url, read);
            files.set(`${lat},${lon}`, info);
            // ...and which blocks inside them
            const col = (x: number) => Math.floor((x - info.lon0) / info.stepLon);
            const row = (y: number) => Math.floor((info.lat0 - y) / info.stepLat);
            const c0 = Math.max(0, col(box.west - margin)), c1 = Math.min(info.width - 1, col(box.east + margin));
            const r0 = Math.max(0, row(box.north + margin)), r1 = Math.min(info.height - 1, row(box.south - margin));
            const tilesAcross = Math.ceil(info.width / info.tileWidth);
            for (let ty = Math.floor(r0 / info.tileHeight); ty <= Math.floor(r1 / info.tileHeight); ty++) {
                for (let tx = Math.floor(c0 / info.tileWidth); tx <= Math.floor(c1 / info.tileWidth); tx++) {
                    const key = `${lat},${lon},${tx},${ty}`;
                    blocks.set(key, { info, tx, ty, data: null });
                    jobs.push({ key, url, info, tx, ty });
                    void tilesAcross;
                }
            }
        }
    }

    let done = 0;
    await Promise.all(jobs.map(async job => {
        const index = job.ty * Math.ceil(job.info.width / job.info.tileWidth) + job.tx;
        const raw = await inflate(await read(job.url, job.info.offsets[index], job.info.counts[index]));
        blocks.get(job.key)!.data = decodeTile(raw, job.info);
        progress?.(++done, jobs.length);
    }));

    // One pixel's height, from whichever file and block holds it
    const pixel = (lon: number, lat: number, di: number, dj: number): number => {
        const fileLat = Math.floor(lat), fileLon = Math.floor(lon);
        const info = files.get(`${fileLat},${fileLon}`)!;
        let i = Math.floor((lon - info.lon0) / info.stepLon + 1e-9) + di;
        let j = Math.floor((info.lat0 - lat) / info.stepLat + 1e-9) + dj;
        // (stepping over a file edge: ask the neighbouring file)
        if (i < 0 || j < 0 || i >= info.width || j >= info.height) {
            return pixel(lon + di * info.stepLon, lat - dj * info.stepLat, 0, 0);
        }
        i = Math.min(info.width - 1, i);
        j = Math.min(info.height - 1, j);
        const tx = Math.floor(i / info.tileWidth), ty = Math.floor(j / info.tileHeight);
        const block = blocks.get(`${fileLat},${fileLon},${tx},${ty}`);
        if (!block?.data) return NaN;
        return block.data[(j - ty * info.tileHeight) * info.tileWidth + (i - tx * info.tileWidth)];
    };

    const cubic = (p0: number, p1: number, p2: number, p3: number, t: number) =>
        p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));

    return (lon: number, lat: number) => {
        const info = files.get(`${Math.floor(lat)},${Math.floor(lon)}`)!;
        const fi = (lon - info.lon0) / info.stepLon;
        const fj = (info.lat0 - lat) / info.stepLat;
        const ti = fi - Math.floor(fi), tj = fj - Math.floor(fj);
        // the pixel at (floor) and its neighbours, -1..+2 in each direction
        const baseLon = info.lon0 + Math.floor(fi) * info.stepLon + info.stepLon * 0.5;
        const baseLat = info.lat0 - Math.floor(fj) * info.stepLat - info.stepLat * 0.5;
        const rows: number[] = [];
        for (let dj = -1; dj <= 2; dj++) {
            const p = [-1, 0, 1, 2].map(di => pixel(baseLon, baseLat, di, dj));
            rows.push(cubic(p[0], p[1], p[2], p[3], ti));
        }
        return cubic(rows[0], rows[1], rows[2], rows[3], tj);
    };
}
