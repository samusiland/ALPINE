import { player } from '../player';
import { sunAt } from '../dayClock';
import type { PhotoSubject, Shot } from '../photoBook';
import type { ResortGround } from './resortGround.ts';
import type { Wildlife } from './wildlife.ts';
import { toLocal } from './geo.ts';

// --------------------------------------------------
// WHAT'S WORTH A PICTURE AROUND ZERMATT (the book: photoBook.ts)
//   WILDLIFE    the animals really about in winter (wildlife.ts)
//   MOUNTAINS   the great peaks round Zermatt, big in the picture
//   VIEWS       the famous views: the Matterhorn in the Riffelsee, the
//               Stellisee and the Leisee, from the Gornergrat, at sunrise
//               and by night, and the village church
//   ACTION      you, high in the air; you and the Matterhorn
// Hidden behind the mountain doesn't count: the snow between the camera
// and the subject is checked.
// --------------------------------------------------

type Kind = 'ibex' | 'ibexFemale' | 'chamois' | 'hare' | 'chough';

const FRAME = 0.85;             // within this much of the middle of the picture (1: the edge)
const PEAK_SIZE = 700;          // metres: about how much of a peak is in a good picture

// The lakes, by where they really are (the map's water has no names; ice fishing names them too)
export const LAKES = [
    { id: 'riffelsee', name: 'Matterhorn in the Riffelsee', lat: 45.98334, lon: 7.76210, hint: 'At the lake below Rotenboden (Gornergrat railway)' },
    { id: 'stellisee', name: 'Matterhorn in the Stellisee', lat: 46.01148, lon: 7.79122, hint: 'At the lake above Blauherd' },
    { id: 'leisee', name: 'Matterhorn in the Leisee', lat: 46.01504, lon: 7.77232, hint: 'At the little lake just below Sunnegga' }
];
const CHURCH = { x: 1870, z: -6221 };       // St. Mauritius, on the Kirchplatz

export function photoSubjects(ground: ResortGround, wildlife: Wildlife): PhotoSubject[] {
    const resort = ground.resort;
    const height = (x: number, z: number) => ground.surfaceHeight(x, z);

    // nothing but air between the camera and the point (the last bit, the
    // subject itself, doesn't count)
    const clear = (s: Shot, x: number, y: number, z: number): boolean => {
        const c = s.camera;
        const d = Math.hypot(x - c.x, z - c.z);
        const steps = Math.min(80, Math.max(8, Math.ceil(d / 60)));
        for (let i = 1; i < steps; i++) {
            const t = i / steps;
            if (t > 0.97) break;
            const px = c.x + (x - c.x) * t, pz = c.z + (z - c.z) * t;
            if (height(px, pz) > c.y + (y - c.y) * t) return false;
        }
        return true;
    };
    const framed = (v: { sx: number; sy: number } | null, edge = FRAME) => !!v && Math.abs(v.sx) < edge && Math.abs(v.sy) < edge;

    const peak = (name: string) => {
        const p = resort.peaks.find(q => q.name === name);
        if (!p) return null;
        const [x, z] = p.point;
        return { x, z, y: Math.max(p.height, height(x, z)) - 25 };
    };
    // a peak in the picture: null if not, '' if good, else what's wrong
    const peakShot = (s: Shot, p: { x: number; y: number; z: number } | null, share = 0.15): string | null => {
        if (!p) return null;
        const v = s.view(p.x, p.y, p.z, PEAK_SIZE);
        if (!framed(v) || v!.distance > 30000) return null;
        if (!clear(s, p.x, p.y, p.z)) return 'hidden behind the mountain';
        if (v!.share < share) return 'zoom in (mouse wheel)';
        return '';
    };
    const matterhorn = peak('Matterhorn');

    const subjects: PhotoSubject[] = [];

    // ---- WILDLIFE ----
    const animal = (id: string, kinds: Kind[], name: string, hint: string, chf: number, rep: number) => {
        subjects.push({
            id, page: 'WILDLIFE', name, hint, chf, rep,
            check: s => {
                let best: string | null = null;
                for (const a of wildlife.photoTargets()) {
                    if (!kinds.includes(a.kind)) continue;
                    const v = s.view(a.x, a.y, a.z, a.size);
                    if (!framed(v, 0.9) || !clear(s, a.x, a.y, a.z)) continue;
                    if (v!.share >= 0.05) return '';
                    best = 'closer, or zoom in';
                }
                return best;
            }
        });
    };
    animal('ibex', ['ibex'], 'Alpine ibex', 'Big horns, on the rocks round the Riffelhorn, Gornergrat and Hohtälli', 250, 100);
    animal('ibex-nanny', ['ibexFemale'], 'Ibex nanny', 'The females, with shorter horns, in the same herds', 200, 80);
    animal('chamois', ['chamois'], 'Chamois', 'Shy: steep slopes at the forest edge. Zoom from afar', 300, 120);
    animal('hare', ['hare'], 'Mountain hare', 'White in winter, sitting still at the forest edges', 250, 100);
    animal('chough', ['chough'], 'Alpine chough', 'Black birds with yellow beaks, round the mountain restaurants', 150, 60);

    // ---- MOUNTAINS ----
    const mountain = (id: string, names: string[], name: string, hint: string) => {
        const points = names.map(peak).filter(p => p);
        if (!points.length) return;
        subjects.push({
            id, page: 'MOUNTAINS', name, hint, chf: 200, rep: 80,
            check: s => {
                let best: string | null = null;
                for (const p of points) {
                    const r = peakShot(s, p);
                    if (r === '') return '';
                    // (behind a ridge: not worth a word, it isn't in the picture)
                    if (r !== null && !r.startsWith('hidden')) best = r;
                }
                return best;
            }
        });
    };
    mountain('matterhorn', ['Matterhorn'], 'Matterhorn', '4,478 m: you can see it from almost everywhere');
    mountain('dent-blanche', ['Dent Blanche'], 'Dent Blanche', 'West of Zermatt, from the Rothorn or Schwarzsee');
    mountain('ober-gabelhorn', ['Ober Gabelhorn'], 'Ober Gabelhorn', 'West of the village, above the Trift valley');
    mountain('breithorn', ['Breithorn Occidentale / Westgipfel', 'Breithorn Centrale'], 'Breithorn', 'The broad snowy one beside the Klein Matterhorn');
    mountain('liskamm', ['Liskamm Westgipfel', 'Liskamm Ostgipfel'], 'Liskamm', 'The long ridge east of Castor, from the Gornergrat');
    mountain('castor-pollux', ['Castor', 'Pollux'], 'Castor and Pollux', 'The twins between the Breithorn and the Liskamm');
    mountain('dent-herens', ["Dent d'Hérens"], "Dent d'Hérens", 'West of the Matterhorn, on the Italian border');

    // ---- VIEWS ----
    for (const lake of LAKES) {
        const [lx, lz] = toLocal(resort.origin, lake.lon, lake.lat);
        const ly = height(lx, lz);
        subjects.push({
            id: lake.id, page: 'VIEWS', name: lake.name, hint: lake.hint, chf: 300, rep: 120,
            check: s => {
                const c = s.camera;
                if (Math.hypot(c.x - lx, c.z - lz) > 160 || Math.abs(c.y - ly) > 40) return null;
                const r = peakShot(s, matterhorn, 0.1);
                return r === null ? 'point it at the Matterhorn' : r;
            }
        });
    }
    const gornergrat = peak('Gornergrat');
    if (gornergrat && matterhorn) subjects.push({
        id: 'gornergrat', page: 'VIEWS', name: 'The view from the Gornergrat', hint: 'The Matterhorn from the top of the Gornergrat railway', chf: 300, rep: 120,
        check: s => {
            if (Math.hypot(s.camera.x - gornergrat.x, s.camera.z - gornergrat.z) > 500) return null;
            const r = peakShot(s, matterhorn, 0.1);
            return r === null ? 'point it at the Matterhorn' : r;
        }
    });
    if (matterhorn) {
        subjects.push({
            id: 'sunrise', page: 'VIEWS', name: 'Matterhorn at sunrise', hint: 'The first sun turns its top gold: be out at dawn', chf: 350, rep: 140,
            check: s => {
                const sun = sunAt();
                if (sun.azimuth > 180 || sun.elevation < -3 || sun.elevation > 3) return null;
                return peakShot(s, matterhorn, 0.12);
            }
        });
        subjects.push({
            id: 'night', page: 'VIEWS', name: 'Matterhorn by night', hint: 'Under the stars, after dark', chf: 350, rep: 140,
            check: s => sunAt().elevation < -8 ? peakShot(s, matterhorn, 0.12) : null
        });
    }
    subjects.push({
        id: 'church', page: 'VIEWS', name: 'St. Mauritius church', hint: 'The village church on the Kirchplatz, Zermatt', chf: 200, rep: 80,
        check: s => {
            const y = height(CHURCH.x, CHURCH.z) + 14;
            const v = s.view(CHURCH.x, y, CHURCH.z, 30);
            if (!framed(v) || v!.distance > 400) return null;
            return v!.share < 0.3 ? 'closer, or zoom in' : '';
        }
    });

    // ---- ACTION ----
    const you = (s: Shot, share: number): string | null => {
        const v = s.view(player.x, player.y + 0.9, player.z, 1.8);
        if (!framed(v)) return null;
        return v!.share < share ? 'closer, or zoom in' : '';
    };
    subjects.push({
        id: 'big-air', page: 'ACTION', name: 'Big air', hint: 'Yourself at least 3 m up: press P in the middle of a jump', chf: 250, rep: 100,
        check: s => {
            if (!player.airborne || player.heightAboveGround < 3 || player.gliding || player.wingsuit) return null;
            return you(s, 0.12);
        }
    });
    if (matterhorn) subjects.push({
        id: 'you-matterhorn', page: 'ACTION', name: 'You and the Matterhorn', hint: 'Yourself in the picture, the Matterhorn behind you', chf: 250, rep: 100,
        check: s => {
            const me = you(s, 0.06);
            if (me === null) return null;
            const r = peakShot(s, matterhorn, 0.08);
            if (r === null) return null;
            return me || r;
        }
    });
    return subjects;
}
