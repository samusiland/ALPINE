import { SPECIES, picture } from './fishingLog';
import type { FishKind } from './resort/fishModels';

// --------------------------------------------------
// YOUR CATCH (ice fishing: resort/iceFishing.ts)
// A fish on the ice: a card with its picture slides in at the top for a
// few seconds: what it is, how long, how heavy, and whether it's your
// first of its kind or your biggest.
// --------------------------------------------------

export interface Catch {
    kind: FishKind;
    cm: number;
    weight: string;
    badge: string;          // YOUR FIRST, NEW BEST or ''
    record: string;         // what your best was (or is)
    back: string;           // why it goes back in the hole, or ''
}

const SHOWN_FOR = 6000;     // ms

let card: HTMLDivElement | null = null;
let timer = 0;

export function showCatchCard(c: Catch) {
    if (!card) {
        card = document.createElement('div');
        card.className = 'catch-card';
        document.querySelector('#hud')!.appendChild(card);
    }
    const species = SPECIES.find(s => s.kind === c.kind)!;
    card.innerHTML = `
        <div class="catch-card-top">YOU CAUGHT${c.badge ? `<em>${c.badge}</em>` : ''}</div>
        <img src="${picture(c.kind, true, 3)}" alt="">
        <b>${species.name}</b><i>${species.latin}</i>
        <div class="catch-card-size">${c.cm} CM<span>${c.weight}</span></div>
        ${c.record ? `<div class="catch-card-note">${c.record}</div>` : ''}
        ${c.back ? `<div class="catch-card-note">${c.back}</div>` : ''}`;
    void card.offsetWidth;                  // (so it slides in, the first time too)
    card.classList.add('shown');
    window.clearTimeout(timer);
    timer = window.setTimeout(hideCatchCard, SHOWN_FOR);
}

export function hideCatchCard() {
    window.clearTimeout(timer);
    card?.classList.remove('shown');
}
