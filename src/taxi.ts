import { career, formatChf } from './career';

// --------------------------------------------------
// TAXIS
// Zermatt's little electric taxis can be hired: press T on a street in
// the village, pick where to go, and a taxi comes to pick you up. Walk
// up to it and press E to get in (that's when you pay). The ride follows
// the real streets; hold W to hurry the driver, or E to skip to the end.
//
// The fare is like a real taxi's: a fixed charge for the ride, plus so
// much for each kilometre (Zermatt's taxis are not cheap).
// --------------------------------------------------

const BASE_FARE = 10;               // CHF for any ride
const PER_KM = 12;                  // CHF per kilometre

export interface TaxiRow {
    id: string;
    name: string;
    group: string;                  // e.g. 'TRAINS & LIFTS'
    metres: number;                 // by road
    fare: number;                   // CHF
}

interface TaxiService {
    // where you could go from here ('problem' if you can't call one now)
    rows(): { rows: TaxiRow[]; problem: string };
    // book a ride: '' if a taxi is on its way, otherwise why not
    book(id: string): string;
}

let service: TaxiService | null = null;

// The resort hands over its taxi service
export function registerTaxis(s: TaxiService) {
    service = s;
}

export function taxiFare(metres: number): number {
    return Math.round(BASE_FARE + metres / 1000 * PER_KM);
}

export function bookTaxi(id: string): string {
    return service ? service.book(id) : 'There are no taxis here.';
}

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

// The page in the menu: where to, how far, what it costs
export function taxiPageHtml(message = ''): string {
    const { rows, problem } = service ? service.rows() : { rows: [], problem: 'There are no taxis here.' };
    const groups: string[] = [];
    for (const row of rows) if (!groups.includes(row.group)) groups.push(row.group);
    const sections = groups.map(group => {
        const items = rows.filter(r => r.group === group).map(row => {
            const minutes = Math.max(1, Math.round(row.metres / 5 / 60));
            return `
                <div class="shop-item">
                    <div class="shop-item-text">
                        <div class="shop-item-name">${escape(row.name)}</div>
                        <div class="shop-item-description">${(row.metres / 1000).toFixed(1)} km by road · about ${minutes} min</div>
                    </div>
                    <button class="shop-button buy${career.chf < row.fare ? ' poor' : ''}" data-action="taxi-go" data-taxi="${escape(row.id)}">${formatChf(row.fare)}</button>
                </div>`;
        }).join('');
        return `<div class="menu-section"><div class="menu-heading">${group}</div>${items}</div>`;
    }).join('');
    const note = problem || message;
    return `
        <div class="shop-header">
            <div class="shop-name">Where to?</div>
            <div class="shop-money">${formatChf(career.chf)}</div>
        </div>
        ${note ? `<div class="shop-message">${escape(note)}</div>` : ''}
        ${problem ? '' : `<div class="shop-item-description">${formatChf(BASE_FARE)} a ride + ${formatChf(PER_KM)} a kilometre. You pay when you get in.</div>`}
        ${sections}`;
}
