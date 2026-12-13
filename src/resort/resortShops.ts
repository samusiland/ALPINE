import { player } from '../player';
import { isMenuOpen, openShop } from '../menu';
import type { Place } from './villageData.ts';

// --------------------------------------------------
// THE SPORTS SHOPS
// The village's real sports shops (from the map). Walk up to one (or
// stop by it on your skis) and press ENTER to go in: the shop page opens
// (see equipment.ts), with the game paused while you shop.
// --------------------------------------------------

const REACH = 20;                   // metres from the shop's spot on the map

export class ResortShops {
    private readonly shops: Place[];
    private readonly hint: HTMLDivElement;
    private enter = false;
    private shown = '';

    constructor(places: Place[]) {
        this.shops = places.filter(p => p.kind === 'sports' && p.name);
        this.hint = document.createElement('div');
        this.hint.className = 'race-hint shop-hint';
        document.querySelector('#hud')!.appendChild(this.hint);
        window.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.repeat && !isMenuOpen()) this.enter = true;
        });
        console.log(`ALPINE: ${this.shops.length} sports shops`);
    }

    // The shop you're at (null if none)
    private nearest(): Place | null {
        let best: Place | null = null, bestDistance = REACH;
        for (const shop of this.shops) {
            const d = Math.hypot(shop.point[0] - player.x, shop.point[1] - player.z);
            if (d < bestDistance) { bestDistance = d; best = shop; }
        }
        return best;
    }

    update(racing: boolean) {
        const enter = this.enter;
        this.enter = false;
        const free = !racing && !player.riding && !player.onCarpet && player.towed < 0 && !player.airborne && !player.gliding && player.speed < 3;
        const shop = free ? this.nearest() : null;
        const text = shop ? `${shop.name.toUpperCase()} · SKI SHOP\nPRESS ENTER TO GO IN` : '';
        if (text !== this.shown) {
            this.shown = text;
            this.hint.textContent = text;
            this.hint.style.display = text ? 'block' : 'none';
        }
        if (shop && enter) {
            // (the hint goes while you're inside)
            this.shown = '';
            this.hint.style.display = 'none';
            openShop(shop.name);
        }
    }

    // Spots for the map
    get places(): Place[] {
        return this.shops;
    }
}
