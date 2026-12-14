import { career, formatChf } from './career';
import { avalancheHtml } from './avalanche';

// --------------------------------------------------
// HELI-SKIING
// Press H: pick one of the high, untouched powder runs far from any
// lift. The helicopter takes off from the heliport, lands beside you,
// and when you're in (E: that's when you pay) flies you up and drops
// you on the snow at the top. Ski all the way down: a finished heli
// run earns reputation.
//
// The price is like a real heli drop's: a fixed charge, plus more for
// a longer run (more vertical metres) and a longer flight.
// --------------------------------------------------

export interface HeliRow {
    id: string;
    name: string;
    height: number;                 // metres above sea level at the drop
    vertical: number;               // metres of descent to the bottom
    flight: number;                 // metres of flying from where you are
    price: number;                  // CHF
}

interface HeliService {
    // where you could be dropped ('problem' if not now)
    rows(): { rows: HeliRow[]; problem: string };
    // book a drop: '' if the helicopter is on its way, otherwise why not
    book(id: string): string;
}

let service: HeliService | null = null;

export function registerHeli(s: HeliService) {
    service = s;
}

export function heliPrice(vertical: number, flight: number): number {
    return Math.round((140 + vertical * 0.1 + flight / 1000 * 8) / 10) * 10;
}

export function bookHeli(id: string): string {
    return service ? service.book(id) : 'There is no helicopter here.';
}

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

// The page in the menu: the drops, how high, how long, what it costs
export function heliPageHtml(message = ''): string {
    const { rows, problem } = service ? service.rows() : { rows: [], problem: 'There is no helicopter here.' };
    const items = rows.map(row => `
        <div class="shop-item">
            <div class="shop-item-text">
                <div class="shop-item-name">${escape(row.name)}</div>
                <div class="shop-item-description">Drop at ${row.height.toLocaleString('en-GB')} m · ${row.vertical.toLocaleString('en-GB')} m of untracked powder · ${(row.flight / 1000).toFixed(1)} km flight</div>
            </div>
            <button class="shop-button buy${career.chf < row.price ? ' poor' : ''}" data-action="heli-go" data-heli="${escape(row.id)}">${formatChf(row.price)}</button>
        </div>`).join('');
    const note = problem || message;
    return `
        <div class="shop-header">
            <div class="shop-name">Where shall we drop you?</div>
            <div class="shop-money">${formatChf(career.chf)}</div>
        </div>
        ${note ? `<div class="shop-message">${escape(note)}</div>` : ''}
        ${problem ? '' : `<div class="shop-item-description">The helicopter lands near you. You pay when you get in. Off-piste, far from the lifts: ski it all the way down for reputation.</div>`}
        ${rows.length ? `<div class="menu-section"><div class="menu-heading">DROPS</div>${items}</div>` : ''}
        ${avalancheHtml('heli')}`;
}
