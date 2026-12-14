import { player } from '../player';
import { isMenuOpen, openRestaurant } from '../menu';
import { registerRestaurants, enterRestaurant, type Restaurant } from '../restaurants';
import type { Place } from './villageData.ts';
import type { ResortGround } from './resortGround.ts';

// --------------------------------------------------
// THE MOUNTAIN RESTAURANTS (see restaurants.ts for the page)
// The real ones, from the map: restaurants, huts and bars up on the
// mountain, not in a village (few other places around them). Stop by
// one (on foot, or slowly on your skis) and press ENTER to go in.
// --------------------------------------------------

const REACH = 25;                   // metres from its spot on the map
const LOWEST = 1700;                // metres: below, it's the valley
const CROWD = 200;                  // metres: other places this close...
const MOST_AROUND = 3;              // ...more than this many: it's in a village

export class ResortRestaurants {
    readonly list: (Restaurant & { x: number; z: number })[] = [];
    private readonly hint: HTMLDivElement;
    private enter = false;
    private shown = '';

    constructor(ground: ResortGround, places: Place[]) {
        const named = places.filter(p => p.name);
        for (const p of named) {
            if (!['restaurant', 'hut', 'cafe', 'bar'].includes(p.kind)) continue;
            const [x, z] = p.point;
            const altitude = Math.round(ground.surfaceHeight(x, z));
            if (altitude < LOWEST) continue;
            const around = named.filter(q => q !== p && Math.hypot(q.point[0] - x, q.point[1] - z) < CROWD).length;
            if (around > MOST_AROUND) continue;
            const hut = p.kind === 'hut' || /(?<!ski)hütte|rifugio|cabane|capanna|bivouac/i.test(p.name);
            // (the Italian side: Breuil-Cervinia and Valtournenche, south-west of the border)
            const italian = /rifugio|ristorante|baita|trattoria|osteria/i.test(p.name) || p.detail.includes('italian') || (x < -2500 && z > 500);
            this.list.push({ id: `${p.name}@${Math.round(x)},${Math.round(z)}`, name: p.name, hut, altitude, italian, x, z });
        }
        registerRestaurants(this.list.length);
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint shop-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.repeat && !isMenuOpen()) this.enter = true;
        });
        console.log(`ALPINE: ${this.list.length} mountain restaurants and huts`);
    }

    private nearest() {
        let best: (typeof this.list)[number] | null = null, bestDistance = REACH;
        for (const r of this.list) {
            const d = Math.hypot(r.x - player.x, r.z - player.z);
            if (d < bestDistance) { bestDistance = d; best = r; }
        }
        return best;
    }

    update(racing: boolean) {
        const enter = this.enter;
        this.enter = false;
        const free = !racing && !player.riding && !player.onCarpet && player.towed < 0 && !player.airborne && !player.gliding && player.speed < 3;
        const here = free ? this.nearest() : null;
        const text = here ? `${here.name.toUpperCase()} · ${here.hut ? 'MOUNTAIN HUT' : 'MOUNTAIN RESTAURANT'} · ${here.altitude.toLocaleString('en-GB')} M\nPRESS ENTER FOR A BREAK` : '';
        if (text !== this.shown) {
            this.shown = text;
            this.hint.textContent = text;
            this.hint.style.display = text ? 'block' : 'none';
        }
        if (here && enter) {
            this.shown = '';
            this.hint.style.display = 'none';
            openRestaurant(enterRestaurant(here));
        }
    }
}
