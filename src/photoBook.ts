import * as pc from 'playcanvas';
import { app, cameraEntity } from './engine';
import { career, earn, formatChf, registerRating, saveCareer } from './career';
import { earnSpin } from './rewardSpins';
import { setPhotoJudge } from './photoMode';
import { showTrick } from './hud';

// --------------------------------------------------
// THE PHOTO BOOK
// Pages of things worth a picture (the list: resort/photoSpots.ts): the
// animals, the great peaks, the famous views (the Matterhorn in the
// Riffelsee...) and you in action. Take a picture in photo mode (P, then
// ENTER) with one in it, big enough and not hidden behind the mountain,
// and it goes in the book: a little copy of your picture on its page,
// and a reward the first time. A whole page full earns a reward spin.
// While photo mode is on, its panel says what's in the picture.
// --------------------------------------------------

export type PhotoPage = 'WILDLIFE' | 'MOUNTAINS' | 'VIEWS' | 'ACTION';
const PAGES: PhotoPage[] = ['WILDLIFE', 'MOUNTAINS', 'VIEWS', 'ACTION'];

export interface PhotoSubject {
    id: string;
    page: PhotoPage;
    name: string;
    hint: string;                   // where to find it
    chf: number;
    rep: number;
    // In the picture now? '' if so, or what's missing ("closer", "zoom in"...),
    // or null when it's nowhere about
    check: (shot: Shot) => string | null;
}

// What the camera sees, for the subjects' checks
export interface Shot {
    camera: pc.Vec3;
    fov: number;                    // degrees, up and down
    // Where a point is in the picture: x, y from -1 to 1 (0 the middle), its
    // distance, and how much of the picture's height something `size`
    // metres big takes up there. null: behind the camera
    view: (x: number, y: number, z: number, size: number) => { sx: number; sy: number; distance: number; share: number } | null;
}

const THUMB_KEY = 'alpine.photobook.v1';
const THUMB_W = 192, THUMB_H = 108;

let subjects: PhotoSubject[] = [];

export function setPhotoSubjects(list: PhotoSubject[]) {
    subjects = list;
}

function taken(): Record<string, string> {
    return (career.photos ??= {});
}

function thumbs(): Record<string, string> {
    try { return JSON.parse(localStorage.getItem(THUMB_KEY) ?? '{}'); } catch { return {}; }
}

// Your photos (the newest first), for the frames on your home's wall (homeInterior.ts)
export function photoThumbs(): { name: string; picture: string }[] {
    const have = taken(), pictures = thumbs();
    return subjects.filter(s => have[s.id] && pictures[s.id])
        .sort((a, b) => (have[b.id] ?? '').localeCompare(have[a.id] ?? ''))
        .map(s => ({ name: s.name, picture: pictures[s.id] }));
}

const camPos = new pc.Vec3();
const forward = new pc.Vec3(), right = new pc.Vec3(), up = new pc.Vec3();
function shot(): Shot {
    camPos.copy(cameraEntity.getPosition());
    forward.copy(cameraEntity.forward);
    right.copy(cameraEntity.right);
    up.copy(cameraEntity.up);
    const fov = cameraEntity.camera!.fov;
    const canvas = app.graphicsDevice;
    const aspect = canvas.width / Math.max(1, canvas.height);
    const tan = Math.tan(fov * Math.PI / 360);
    return {
        camera: camPos,
        fov,
        view(x, y, z, size) {
            const dx = x - camPos.x, dy = y - camPos.y, dz = z - camPos.z;
            const ahead = dx * forward.x + dy * forward.y + dz * forward.z;
            if (ahead <= 0.1) return null;
            const across = dx * right.x + dy * right.y + dz * right.z;
            const above = dx * up.x + dy * up.y + dz * up.z;
            return {
                sx: across / (ahead * tan * aspect),
                sy: -above / (ahead * tan),
                distance: Math.hypot(dx, dy, dz),
                share: size / (2 * ahead * tan)
            };
        }
    };
}

// Everything in the picture now
function inPicture(): { subject: PhotoSubject; missing: string }[] {
    const s = shot();
    const out: { subject: PhotoSubject; missing: string }[] = [];
    for (const subject of subjects) {
        const missing = subject.check(s);
        if (missing !== null) out.push({ subject, missing });
    }
    return out;
}

function live(): string {
    const have = taken();
    const found = Object.keys(have).filter(id => subjects.some(s => s.id === id)).length;
    const now = inPicture();
    const head = `<b>PHOTO BOOK ${found} / ${subjects.length}</b>`;
    if (!now.length) return head;
    // (what's good first, new ones before old)
    now.sort((a, b) => (a.missing ? 1 : 0) - (b.missing ? 1 : 0) || (have[a.subject.id] ? 1 : 0) - (have[b.subject.id] ? 1 : 0));
    const parts = now.slice(0, 3).map(({ subject, missing }) => {
        const label = subject.name.toUpperCase();
        if (missing) return `<span class="photo-missing">${label}: ${missing.toUpperCase()}</span>`;
        return `<span class="photo-ok">${label}${have[subject.id] ? '' : ' · NEW!'}</span>`;
    });
    return `${head} · ${parts.join(' · ')}`;
}

function snap(): ((canvas: HTMLCanvasElement) => void) | null {
    const got = inPicture().filter(p => !p.missing).map(p => p.subject);
    if (!got.length) return null;
    const have = taken();
    const fresh = got.filter(s => !have[s.id]);
    const today = new Date().toISOString().slice(0, 10);
    for (const s of got) have[s.id] = today;
    for (const s of fresh) earn(s.chf, s.rep, `PHOTO BOOK · ${s.name.toUpperCase()}`);
    if (!fresh.length) showTrick(`IN THE PHOTO BOOK: ${got.map(s => s.name.toUpperCase()).join(', ')} (NEW PICTURE)`, 2);
    // a page full: a reward spin
    for (const page of PAGES) {
        const on = subjects.filter(s => s.page === page);
        if (on.length && fresh.some(s => s.page === page) && on.every(s => have[s.id])) earnSpin(`PHOTO BOOK PAGE · ${page}`);
    }
    saveCareer();
    // (a little copy of the picture for its page)
    return canvas => {
        const small = document.createElement('canvas');
        small.width = THUMB_W;
        small.height = THUMB_H;
        const ctx = small.getContext('2d');
        if (!ctx) return;
        const scale = Math.max(THUMB_W / canvas.width, THUMB_H / canvas.height);
        const w = canvas.width * scale, h = canvas.height * scale;
        ctx.drawImage(canvas, (THUMB_W - w) / 2, (THUMB_H - h) / 2, w, h);
        const all = thumbs();
        const url = small.toDataURL('image/jpeg', 0.72);
        for (const s of got) all[s.id] = url;
        try { localStorage.setItem(THUMB_KEY, JSON.stringify(all)); } catch { /* (full: the book still counts it) */ }
    };
}

setPhotoJudge({ live, snap });

// ---------- THE CAREER PAGE ----------

function photoHtml(): string {
    if (!subjects.length) return '';
    const have = taken();
    const pictures = thumbs();
    const found = subjects.filter(s => have[s.id]).length;
    const pages = PAGES.map(page => {
        const on = subjects.filter(s => s.page === page);
        if (!on.length) return '';
        const cards = on.map(s => {
            const got = !!have[s.id];
            const picture = got && pictures[s.id] ? `<img src="${pictures[s.id]}" alt="">` : `<div class="photo-empty">${got ? '✓' : '?'}</div>`;
            return `<div class="photo-card${got ? ' got' : ''}">
                ${picture}
                <b>${s.name}</b>
                <span>${got ? `Taken ${have[s.id]}` : `${s.hint} · ${formatChf(s.chf)}, ${s.rep} REP`}</span>
            </div>`;
        }).join('');
        const done = on.filter(s => have[s.id]).length;
        return `<div class="photo-page-title">${page} <span>${done} / ${on.length}</span></div><div class="photo-grid">${cards}</div>`;
    }).join('');
    return `<div class="menu-section photo-section">
        <div class="menu-heading">PHOTO BOOK <span class="daily-left">${found} OF ${subjects.length}</span></div>
        ${pages}
        <div class="career-help">Press P for photo mode, frame the shot (the wheel zooms) and press ENTER. The panel at the bottom says what's in the picture and whether it's close or big enough. Each new picture earns money and reputation; a full page earns a reward spin.</div>
    </div>`;
}

registerRating(photoHtml, 'goals');
