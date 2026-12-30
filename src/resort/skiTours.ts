import { player } from '../player';
import { career, earn, saveCareer } from '../career';
import { firstSteps } from '../firstSteps';
import { isOpen } from '../unlocks';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// SKI TOURING: real tours from the top of Zermatt's lifts
// Put climbing skins on your skis (K, standing still), walk up to a
// summit or a hut, take them off (K) and ski back down. The classics:
//   - Breithorn (4,164 m) from Matterhorn Glacier Paradise: the "easy
//     4000er", up the glacier plateau and the summit slope
//   - Pollux (4,092 m) and Castor (4,228 m): further east along the
//     glacier, a long day
//   - Oberrothorn (3,413 m) from the Rothorn
//   - Stockhorn summit (3,532 m) from the Stockhorn lift
//   - Monte Rosa Hütte (2,883 m): from Gornergrat down onto the Gorner
//     glacier and across to the hut
// Getting there the first time is worth reputation (repeats a little).
// --------------------------------------------------

interface Tour {
    id: string;
    name: string;
    altitude: number;      // the real height (m)
    x: number; z: number;  // the summit / the hut
    from: string;          // where it starts
    sx: number; sz: number;
    reputation: number;
}

const TOURS: Tour[] = [
    { id: 'breithorn', name: 'BREITHORN', altitude: 4164, x: 1950, z: 2500, from: 'MATTERHORN GLACIER PARADISE', sx: 541, sz: 2695, reputation: 350 },
    { id: 'pollux', name: 'POLLUX', altitude: 4092, x: 4855, z: 3969, from: 'MATTERHORN GLACIER PARADISE', sx: 541, sz: 2695, reputation: 450 },
    { id: 'castor', name: 'CASTOR', altitude: 4228, x: 5470, z: 4743, from: 'MATTERHORN GLACIER PARADISE', sx: 541, sz: 2695, reputation: 550 },
    { id: 'oberrothorn', name: 'OBERROTHORN', altitude: 3413, x: 6979, z: -7121, from: 'ROTHORN', sx: 5785, sz: -6449, reputation: 220 },
    { id: 'stockhorn', name: 'STOCKHORN', altitude: 3532, x: 8913, z: -2464, from: 'STOCKHORN', sx: 7766, sz: -2579, reputation: 160 },
    { id: 'monterosa', name: 'MONTE ROSA HÜTTE', altitude: 2883, x: 7116, z: 731, from: 'GORNERGRAT', sx: 4830, sz: -2206, reputation: 260 }
];

const REACH = 35;          // m from the summit cairn / the hut that counts as there
const RIDGE = 110;         // ... or this close and nearly as high (on the summit ridge)
const RIDGE_DROP = 12;     // m below the top that still counts as on top
const START_NEAR = 220;    // m from a tour's start: "a tour starts here"
const GUIDE_RANGE = 7000;  // m: tours further away than this aren't suggested

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function compass(dx: number, dz: number): string {
    const bearing = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;   // 0 = north (-z)
    return COMPASS[Math.round(bearing / 45) % 8];
}

function km(metres: number): string {
    return metres >= 1000 ? `${(metres / 1000).toFixed(1)} KM` : `${Math.round(metres / 10) * 10} M`;
}

export class SkiTours {
    private readonly hint: HTMLDivElement;
    private shown = '';
    private here = '';       // the tour whose goal we are standing at (only rewarded once per visit)

    private readonly tops = new Map<string, number>();   // the highest ground at each goal

    constructor(ground: ResortGround) {
        for (const tour of TOURS) {
            let top = -Infinity;
            for (let dx = -40; dx <= 40; dx += 4) for (let dz = -40; dz <= 40; dz += 4) top = Math.max(top, ground.surfaceHeight(tour.x + dx, tour.z + dz));
            this.tops.set(tour.id, top);
        }
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint shop-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
    }

    get list() { return TOURS; }

    update(racing: boolean) {
        if (racing || player.riding || player.climbing || player.gliding || player.wingsuit || player.airborne) {
            this.setHint('');
            return;
        }
        const done = career.tours ?? [];

        // at a goal: under your own power (skins or boots)
        const at = TOURS.find(t => this.arrived(t));
        if (!at) this.here = '';
        else if (at.id !== this.here && (player.skinning || player.onFoot)) {
            this.here = at.id;
            const first = !done.includes(at.id);
            if (first) career.tours = [...done, at.id];
            earn(0, first ? at.reputation : Math.round(at.reputation / 4),
                `SKI TOUR · ${at.name} ${at.altitude.toLocaleString('en-US')} M${first ? '' : ' (AGAIN)'}`);
            saveCareer();
        }

        if (player.skinning && at) {
            this.setHint(`${at.name} ${at.altitude.toLocaleString('en-US')} M · YOU'RE ON TOP\nK: SKINS OFF, THEN SKI DOWN`);
            return;
        }
        if (player.skinning) {
            // where to: the nearest tour not done yet (else the nearest at all)
            const near = (t: Tour) => Math.hypot(player.x - t.x, player.z - t.z);
            const open = TOURS.filter(t => !done.includes(t.id) && near(t) < GUIDE_RANGE);
            const pool = open.length ? open : TOURS.filter(t => near(t) < GUIDE_RANGE);
            const goal = pool.sort((a, b) => near(a) - near(b))[0];
            if (!goal) { this.setHint('SKINS ON · NO TOUR NEARBY: TRY MATTERHORN GLACIER PARADISE, ROTHORN, STOCKHORN OR GORNERGRAT'); return; }
            const d = near(goal);
            if (this.arrived(goal)) { this.setHint(`${goal.name} · YOU'RE THERE · K TO TAKE THE SKINS OFF AND SKI DOWN`); return; }
            const climb = (this.tops.get(goal.id) ?? player.y) - player.y;
            const up = climb > 15 ? ` · ${Math.round(climb / 10) * 10} M TO CLIMB` : climb < -15 ? ` · ${Math.round(-climb / 10) * 10} M DOWN` : '';
            this.setHint(`SKI TOUR · ${goal.name} ${goal.altitude.toLocaleString('en-US')} M\n${km(d)} ${compass(goal.x - player.x, goal.z - player.z)}${up}`);
            return;
        }

        // standing at the start of a tour on skis: tell them it's here
        // (once you've found your feet: firstSteps.ts)
        if (!player.onFoot && player.speed < 2 && firstSteps() >= 2 && isOpen('touring')) {
            const starts = TOURS.filter(t => Math.hypot(player.x - t.sx, player.z - t.sz) < START_NEAR);
            if (starts.length) {
                const names = starts.map(t => `${t.name}${done.includes(t.id) ? ' ✓' : ''}`).join(' · ');
                this.setHint(`SKI TOURS FROM HERE: ${names}\nK: CLIMBING SKINS ON`);
                return;
            }
        }
        this.setHint('');
    }

    private arrived(tour: Tour): boolean {
        const d = Math.hypot(player.x - tour.x, player.z - tour.z);
        return d < REACH || (d < RIDGE && player.y > (this.tops.get(tour.id) ?? Infinity) - RIDGE_DROP);
    }

    private setHint(text: string) {
        if (text === this.shown) return;
        this.shown = text;
        this.hint.textContent = text;
        this.hint.style.display = text ? 'block' : 'none';
    }
}
