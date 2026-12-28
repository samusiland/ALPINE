import { registerRating } from './career';
import { paintSkin, depth, FIN_COLOURS, type FishKind } from './resort/fishModels';

// --------------------------------------------------
// THE FISHING LOG (career page: FISHING)
// Every kind of fish the lakes have (resort/iceFishing.ts), as a card:
// a picture of the fish (painted with the same skin as the one you pull
// up through the ice), your biggest, how many you've caught, where it
// lives and a little about it. The ones you haven't caught yet show as a
// shadow, with where to look for them. Saved in the browser.
// --------------------------------------------------

const SAVE_KEY = 'alpine-fishing';

export interface FishLog {
    caught: number;
    best: Record<string, number>;       // by name: your biggest (cm)
    count?: Record<string, number>;     // by name: how many (older saves have none)
}

export function loadFishLog(): FishLog {
    try {
        const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null') as FishLog | null;
        if (saved && typeof saved.caught === 'number' && saved.best) return saved;
    } catch { /* (a broken save: start a new log) */ }
    return { caught: 0, best: {} };
}

export function saveFishLog(log: FishLog) {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(log)); } catch { /* (full: just not kept) */ }
}

// The fish (the names are the log's keys; where they live is what the
// Swiss fauna records have for the first four, as resort/iceFishing.ts
// stocks the lakes; the last four are fish that mountain lakes in
// Switzerland are stocked with: here, rare ones to find)
export const SPECIES: { kind: FishKind; name: string; latin: string; where: string; about: string; rule: string }[] = [
    { kind: 'rainbow', name: 'Rainbow trout', latin: 'Oncorhynchus mykiss', where: 'Riffelsee, Stellisee, Leisee and the smaller lakes',
        about: 'From North America: the lakes are stocked with it for anglers. The pink band along its side gives it the name.', rule: 'Keep from 24 cm' },
    { kind: 'brook', name: 'Brook trout', latin: 'Salvelinus fontinalis', where: 'Riffelsee and the smaller lakes',
        about: 'Really a char, from North America, put in the high lakes long ago. Red spots in blue rings, white-edged fins.', rule: 'Keep from 24 cm' },
    { kind: 'brown', name: 'Brown trout', latin: 'Salmo trutta', where: 'Riffelsee and the smaller lakes',
        about: 'The Alps’ own trout: golden sides, black spots and red ones in pale rings. The wariest of them.', rule: 'Keep from 24 cm' },
    { kind: 'minnow', name: 'Minnow', latin: 'Phoxinus', where: 'Every lake below 2,800 m',
        about: 'A little native fish that swims in shoals, found in lakes high up in the Alps. Rarely over 10 cm.', rule: 'Always goes back' },
    { kind: 'char', name: 'Arctic char', latin: 'Salvelinus alpinus', where: 'Now and then in every lake below 2,800 m',
        about: 'A cold-water fish left in the Alps by the ice age. In winter its belly glows orange-red.', rule: 'Keep from 22 cm' },
    { kind: 'lake', name: 'Lake trout', latin: 'Salvelinus namaycush', where: 'Rare: the deep Riffelsee and the smaller lakes',
        about: 'The big one, from Canada: the Swiss call it namaycush. Stocked in cold mountain lakes, where it hunts other fish.', rule: 'The one that breaks lines' },
    { kind: 'tiger', name: 'Tiger trout', latin: 'Salmo trutta × Salvelinus fontinalis', where: 'Very rare: Riffelsee and the smaller lakes',
        about: 'A cross between a brown and a brook trout, striped like a tiger. It can have no young of its own.', rule: 'Keep from 24 cm' },
    { kind: 'golden', name: 'Golden trout', latin: 'Oncorhynchus mykiss, golden form', where: 'Very rare: Stellisee and Leisee',
        about: 'A rainbow trout bred for its golden colour, let into fishing lakes as a prize catch.', rule: 'Keep from 24 cm' }
];

// A side view of the fish (head to the right), or its shadow
// (`sharp`: drawn that many times bigger, for the catch's card)
const pictures = new Map<string, string>();
export function picture(kind: FishKind, caught: boolean, sharp = 1): string {
    const key = `${kind}${caught ? '' : '-shadow'}${sharp}`;
    const done = pictures.get(key);
    if (done) return done;
    const canvas = document.createElement('canvas');
    canvas.width = 256 * sharp; canvas.height = 96 * sharp;
    const g = canvas.getContext('2d')!;
    g.scale(sharp, sharp);
    const len = 196, x0 = 44, cy = 46;
    const X = (t: number) => x0 + t * len;
    const top = (t: number) => cy - depth(t) * len;
    const bottom = (t: number) => cy + depth(t) * len * 0.9;
    const [r, gr, b] = FIN_COLOURS[kind].map(v => Math.round(v * 255));
    const finColour = caught ? `rgba(${r},${gr},${b},0.85)` : 'rgba(255,255,255,0.09)';
    const polygon = (points: [number, number][]) => {
        g.beginPath();
        points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
        g.closePath();
        g.fill();
    };

    // the fins (behind the body): forked tail, dorsal, adipose, anal, pectoral
    g.fillStyle = finColour;
    polygon([[X(0.01), cy - 0.022 * len], [X(-0.16), cy - 0.12 * len], [X(-0.07), cy], [X(-0.16), cy + 0.12 * len], [X(0.01), cy + 0.022 * len]]);
    polygon([[X(0.45), top(0.45) + 2], [X(0.53), top(0.53) - 0.075 * len], [X(0.6), top(0.58) - 0.05 * len], [X(0.63), top(0.63) + 2]]);
    if (kind !== 'minnow') polygon([[X(0.21), top(0.21) + 1], [X(0.235), top(0.235) - 0.025 * len], [X(0.27), top(0.27) + 1]]);
    polygon([[X(0.3), bottom(0.3) - 2], [X(0.34), bottom(0.34) + 0.05 * len], [X(0.4), bottom(0.4) + 0.035 * len], [X(0.42), bottom(0.42) - 2]]);
    polygon([[X(0.4), bottom(0.4) - 2], [X(0.36), bottom(0.4) + 0.035 * len], [X(0.45), bottom(0.45) - 2]]);

    // the body, its skin clipped to the outline
    g.beginPath();
    for (let i = 0; i <= 40; i++) { const t = i / 40; i ? g.lineTo(X(t), top(t)) : g.moveTo(X(t), top(t)); }
    for (let i = 40; i >= 0; i--) { const t = i / 40; g.lineTo(X(t), bottom(t)); }
    g.closePath();
    if (!caught) {
        g.fillStyle = 'rgba(255,255,255,0.12)';
        g.fill();
    } else {
        g.save();
        g.clip();
        g.drawImage(paintSkin(kind), X(0), cy - 0.1 * len, len, 0.19 * len);
        // (round: lit from above, darker towards the belly's edge)
        const shade = g.createLinearGradient(0, cy - 0.1 * len, 0, cy + 0.09 * len);
        shade.addColorStop(0, 'rgba(255,255,255,0.12)');
        shade.addColorStop(0.5, 'rgba(255,255,255,0)');
        shade.addColorStop(1, 'rgba(0,0,0,0.25)');
        g.fillStyle = shade;
        g.fillRect(0, 0, 256, 96);
        g.restore();
        // the pectoral fin over the body, the eye
        g.fillStyle = finColour;
        polygon([[X(0.8), cy + 0.03 * len], [X(0.7), cy + 0.075 * len], [X(0.74), cy + 0.035 * len]]);
        g.fillStyle = '#111';
        g.beginPath(); g.arc(X(0.89), cy - 0.018 * len, 3, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.8)';
        g.beginPath(); g.arc(X(0.89) + 1, cy - 0.018 * len - 1, 1, 0, Math.PI * 2); g.fill();
    }
    const url = canvas.toDataURL();
    pictures.set(key, url);
    return url;
}

function logHtml(): string {
    const log = loadFishLog();
    const kinds = SPECIES.filter(s => log.best[s.name] !== undefined).length;
    const cards = SPECIES.map(s => {
        const best = log.best[s.name];
        const got = best !== undefined;
        const count = log.count?.[s.name];
        const record = got ? `BEST ${best} CM${count ? ` · CAUGHT ${count}` : ''}` : 'NOT CAUGHT YET';
        return `<div class="photo-card fish-card${got ? ' got' : ''}">
            <img src="${picture(s.kind, got)}" alt="">
            <b>${s.name} <i>${s.latin}</i></b>
            <span><em>${record}</em><br>${s.where} · ${s.rule}${got ? `<br>${s.about}` : ''}</span>
        </div>`;
    }).join('');
    return `<div class="menu-section photo-section">
        <div class="menu-heading">FISHING LOG <span class="daily-left">${kinds} OF ${SPECIES.length} KINDS · ${log.caught} FISH</span></div>
        <div class="photo-grid fish-grid">${cards}</div>
        <div class="career-help">Stop on a frozen lake (a few metres out from the shore) and press E to drill a hole. When the rod tip dips, press E to strike, then hold W to reel in; when the fish runs, let go or the line snaps. Fish bite best in the morning and evening; above 2,800 m the lakes have none.</div>
    </div>`;
}

registerRating(logHtml, 'fishing');
