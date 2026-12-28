import { profile } from './career';

// --------------------------------------------------
// "BEAT MY RUN" LINKS
// After a race, a speed trap, a jump zone or the ski jump, CHALLENGE A
// FRIEND copies a link. Whoever opens it goes straight to that start,
// with your name and your time (or speed, or distance) to beat, and in a
// race your ghost too when it fits in the link.
//
// No account or server: everything is in the link itself, after the #
// (so it never even reaches the web server). Packed as JSON, squeezed
// (deflate) and written in URL-safe base64.
//
// A link can come from anyone, so what's in it is checked before use:
// its size, every field's type and range, the course has to exist, and
// the name is cut down to plain letters and shown as text only.
// --------------------------------------------------

export type ChallengeKind = 'race' | 'trap' | 'jump' | 'hill';

export interface Challenge {
    kind: ChallengeKind;
    id: string;                 // the race's or the trap's id ('hill' for the ski jump)
    name: string;               // who sent it (plain text, short)
    score: number;              // race: seconds; trap: km/h; jump zone and ski jump: metres
    ghost: GhostSamples | null; // race only: their run, as the game's ghost plays it
}

// x, y, z, heading, lean at GHOST_RATE a second (raceOpponents.ts's format)
export type GhostSamples = Float32Array;

const PREFIX = 'beat=';
const MAX_LINK = 6000;          // characters after the #: longer links aren't sent or read
const MAX_GHOST = 3600;         // characters of ghost in a link (a longer run goes without)
const MAX_NAME = 24;
const GHOST_RATE = 10;          // the game's ghost: samples a second
const LINK_RATE = 5;            // ...and in a link (every other one; filled in again on the way in)
const VALUES = 5;
const RANGES: Record<ChallengeKind, [number, number]> = { race: [5, 1800], trap: [1, 250], jump: [0.5, 400], hill: [0.5, 400] };

// ---------- WRITING ONE ----------

export async function challengeLink(c: Challenge): Promise<string> {
    const body: Record<string, unknown> = { v: 1, k: c.kind, id: c.id, n: cleanName(c.name), s: Math.round(c.score * 100) / 100 };
    if (c.ghost) {
        const g = toBase64Url(await squeeze(packGhost(c.ghost)));
        if (g.length <= MAX_GHOST) body.g = g;
    }
    let packed = toBase64Url(await squeeze(new TextEncoder().encode(JSON.stringify(body))));
    if (packed.length > MAX_LINK) {
        delete body.g;
        packed = toBase64Url(await squeeze(new TextEncoder().encode(JSON.stringify(body))));
    }
    return `${location.origin}${location.pathname}#${PREFIX}${packed}`;
}

// ---------- READING ONE ----------

// The challenge in the address this page was opened with (null: none, or
// not a valid one). The link is taken out of the address bar, so a reload
// doesn't start it again.
export async function challengeFromAddress(): Promise<Challenge | null> {
    const hash = location.hash.slice(1);
    if (!hash.startsWith(PREFIX)) return null;
    history.replaceState(null, '', location.pathname + location.search);
    try {
        return await readChallenge(hash.slice(PREFIX.length));
    } catch {
        return null;
    }
}

async function readChallenge(packed: string): Promise<Challenge | null> {
    if (packed.length > MAX_LINK || !/^[A-Za-z0-9_-]+$/.test(packed)) return null;
    const bytes = await unsqueeze(fromBase64Url(packed), 16384);
    if (!bytes) return null;
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || typeof data !== 'object') return null;
    const d = data as Record<string, unknown>;
    if (d.v !== 1) return null;
    if (d.k !== 'race' && d.k !== 'trap' && d.k !== 'jump' && d.k !== 'hill') return null;
    const kind = d.k;
    if (typeof d.id !== 'string' || !/^[A-Za-z0-9-]{1,40}$/.test(d.id)) return null;
    if (typeof d.s !== 'number' || !Number.isFinite(d.s)) return null;
    const [low, high] = RANGES[kind];
    if (d.s < low || d.s > high) return null;
    const name = typeof d.n === 'string' ? cleanName(d.n) : '';
    let ghost: GhostSamples | null = null;
    if (kind === 'race' && typeof d.g === 'string' && d.g.length <= MAX_GHOST && /^[A-Za-z0-9_-]+$/.test(d.g)) {
        const raw = await unsqueeze(fromBase64Url(d.g), 65536);
        ghost = raw ? unpackGhost(raw) : null;
    }
    return { kind, id: d.id, name: name || 'A friend', score: d.s, ghost };
}

// Plain letters, digits, spaces and a little punctuation; short
export function cleanName(text: string): string {
    return text.normalize('NFC').replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

// Your name as a link shows it ('' if you haven't chosen one)
export function senderName(): string {
    return cleanName(profile().name);
}

// ---------- THE GHOST, SMALL ----------
// Start point as three floats, then per sample (5 a second): the move
// since the last one in decimetres (3 signed bytes), the heading (a byte,
// 256 steps round) and the lean (a signed byte, half degrees). Each move
// is measured from where the last packed one put the ghost, so rounding
// never adds up.

function packGhost(samples: GhostSamples): Uint8Array {
    const step = GHOST_RATE / LINK_RATE;
    const count = Math.min(65535, Math.floor(samples.length / VALUES / step));
    const out = new Uint8Array(4 + 12 + count * 5);
    const view = new DataView(out.buffer);
    out[0] = 0x47; out[1] = 0x31;                       // 'G1'
    view.setUint16(2, count, true);
    let px = samples[0], py = samples[1], pz = samples[2];
    view.setFloat32(4, px, true); view.setFloat32(8, py, true); view.setFloat32(12, pz, true);
    for (let k = 0; k < count; k++) {
        const i = k * step * VALUES, o = 16 + k * 5;
        const dx = clampByte(Math.round((samples[i] - px) * 10));
        const dy = clampByte(Math.round((samples[i + 1] - py) * 10));
        const dz = clampByte(Math.round((samples[i + 2] - pz) * 10));
        px += dx / 10; py += dy / 10; pz += dz / 10;
        view.setInt8(o, dx); view.setInt8(o + 1, dy); view.setInt8(o + 2, dz);
        out[o + 3] = Math.round((((samples[i + 3] % 360) + 360) % 360) / 360 * 256) & 255;
        view.setInt8(o + 4, clampByte(Math.round(samples[i + 4] * 2)));
    }
    return out;
}

function unpackGhost(bytes: Uint8Array): GhostSamples | null {
    if (bytes.length < 16 || bytes[0] !== 0x47 || bytes[1] !== 0x31) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint16(2, true);
    if (count < 2 || bytes.length !== 16 + count * 5) return null;
    let x = view.getFloat32(4, true), y = view.getFloat32(8, true), z = view.getFloat32(12, true);
    if (![x, y, z].every(v => Number.isFinite(v) && Math.abs(v) < 1e6)) return null;
    const packed = new Float32Array(count * VALUES);
    for (let k = 0; k < count; k++) {
        const o = 16 + k * 5;
        x += view.getInt8(o) / 10; y += view.getInt8(o + 1) / 10; z += view.getInt8(o + 2) / 10;
        packed.set([x, y, z, bytes[o + 3] / 256 * 360, view.getInt8(o + 4) / 2], k * VALUES);
    }
    // back to the game's rate: a sample half-way between each pair
    const step = GHOST_RATE / LINK_RATE;
    const total = (count - 1) * step + 1;
    const out = new Float32Array(total * VALUES);
    for (let n = 0; n < total; n++) {
        const k = Math.min(count - 2, Math.floor(n / step)), u = n / step - k;
        const a = k * VALUES, b = a + VALUES;
        for (let v = 0; v < VALUES; v++) {
            let d = packed[b + v] - packed[a + v];
            if (v === 3) d = ((d % 360) + 540) % 360 - 180;          // (the short way round)
            out[n * VALUES + v] = packed[a + v] + d * u;
        }
    }
    return out;
}

const clampByte = (v: number) => Math.max(-127, Math.min(127, v));

// ---------- SQUEEZING (deflate, where the browser has it) ----------
// First byte: 1 = squeezed, 0 = as it is

async function squeeze(bytes: Uint8Array): Promise<Uint8Array> {
    if (typeof CompressionStream === 'undefined') return withFlag(0, bytes);
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return withFlag(1, new Uint8Array(await new Response(stream).arrayBuffer()));
}

// (null: broken, or bigger than `limit` bytes once opened out)
async function unsqueeze(bytes: Uint8Array, limit: number): Promise<Uint8Array | null> {
    if (!bytes.length) return null;
    const body = bytes.subarray(1);
    if (bytes[0] === 0) return body.length <= limit ? body : null;
    if (bytes[0] !== 1 || typeof DecompressionStream === 'undefined') return null;
    const reader = new Blob([body as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) { void reader.cancel(); return null; }
        parts.push(value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
}

function withFlag(flag: number, bytes: Uint8Array): Uint8Array {
    const out = new Uint8Array(bytes.length + 1);
    out[0] = flag;
    out.set(bytes, 1);
    return out;
}

function toBase64Url(bytes: Uint8Array): string {
    let text = '';
    for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
    const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
}

// ---------- THE BUTTON ----------
// After a result: CHALLENGE A FRIEND (or Y) for a while. It copies the
// link; where the browser won't copy, the link is shown to copy by hand.

let offerElement: HTMLDivElement | null = null;
let offerTimer = 0;
let offered: Challenge | null = null;

export function offerChallenge(c: Challenge, seconds = 12) {
    offered = c;
    const el = offerElement ??= makeOffer();
    el.innerHTML = '';
    const button = document.createElement('button');
    button.className = 'challenge-offer-button';
    button.textContent = 'Y  CHALLENGE A FRIEND';
    button.addEventListener('click', () => void copyOffered());
    el.append(button);
    el.classList.add('open');
    window.clearTimeout(offerTimer);
    offerTimer = window.setTimeout(hideOffer, seconds * 1000);
}

export function hideOffer() {
    offered = null;
    offerElement?.classList.remove('open');
}

function makeOffer(): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'challenge-offer';
    (document.querySelector('#hud') ?? document.body).appendChild(el);
    window.addEventListener('keydown', event => {
        if (!offered || event.repeat || event.key.toLowerCase() !== 'y') return;
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
        void copyOffered();
    });
    return el;
}

async function copyOffered() {
    const c = offered;
    const el = offerElement;
    if (!c || !el) return;
    window.clearTimeout(offerTimer);
    const link = await challengeLink({ ...c, name: senderName() || 'A friend' });
    let copied = false;
    try { await navigator.clipboard.writeText(link); copied = true; } catch { /* not allowed here: shown instead */ }
    el.innerHTML = '';
    const note = document.createElement('div');
    note.className = 'challenge-offer-note';
    note.textContent = copied ? 'LINK COPIED · SEND IT TO A FRIEND' : 'COPY THIS LINK AND SEND IT TO A FRIEND';
    el.append(note);
    if (!copied) {
        const field = document.createElement('input');
        field.className = 'challenge-offer-link';
        field.readOnly = true;
        field.value = link;
        el.append(field);
        field.focus();
        field.select();
    }
    if (!senderName()) {
        const tip = document.createElement('div');
        tip.className = 'challenge-offer-tip';
        tip.textContent = 'TIP: NAME YOUR SKIER ON THE CAREER PAGE (ESC) SO THEY KNOW IT\'S YOU';
        el.append(tip);
    }
    offerTimer = window.setTimeout(hideOffer, copied ? 4500 : 20000);
}

// Times and amounts as a link's challenge shows them
export function challengeTarget(c: Challenge, formatTime: (s: number) => string): string {
    return c.kind === 'race' ? formatTime(c.score) : c.kind === 'trap' ? `${Math.round(c.score)} KM/H` : `${c.score.toFixed(1)} M`;
}
