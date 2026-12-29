import { settings, type HeliPaint } from './settings';
import { avalancheHtml } from './avalanche';

// --------------------------------------------------
// YOUR HELICOPTER
// It's yours: press H and call it. It takes off from the heliport and
// lands near you; get in (E) and fly it wherever you like (over the
// Matterhorn, to Italy, onto any summit), land on level snow and get
// out, or jump out in the wingsuit. Nothing to pay. Paint it in your
// own colours on the same page.
// --------------------------------------------------

export interface HeliRow {
    id: string;
    name: string;
    height: number;                 // metres above sea level at the drop
    vertical: number;               // metres of descent to the bottom
    flight: number;                 // metres of flying from where you are
    price: number;                  // CHF
}

// Calling it to fly yourself
export const RENT_ID = 'rent';
// Calling it for a rescue flight with the winch (resort/heliRescue.ts)
export const RESCUE_ID = 'rescue';

interface HeliService {
    // whether it can come now ('problem' if not)
    rows(): { rows: HeliRow[]; problem: string };
    // call it: '' if the helicopter is on its way, otherwise why not
    book(id: string): string;
    // its paint changed (settings.heli)
    repaint(): void;
}

let service: HeliService | null = null;

export function registerHeli(s: HeliService) {
    service = s;
}

// Your own helipads by your homes (homeOutside.ts): called near one, the
// helicopter lands there. And how to find a level, open spot for one.
export interface HomePad {
    x: number; z: number; y: number;
    // on the penthouse's roof (roofHelipad.ts): the helicopter lives there,
    // and you step out of it into your home
    roof?: {
        heading: number;
        half: number;               // half the deck's side
        onIt: () => boolean;        // you're standing up there
        stepOut: (x: number, z: number, heading: number, first: () => void) => boolean;
    };
}
let homePads: HomePad[] = [];
let padFinder: ((x: number, z: number) => { x: number; z: number; y: number } | null) | null = null;

export function setHomePads(pads: HomePad[]) {
    homePads = pads;
}

// The nearest of them
export function homePadNear(x: number, z: number): HomePad | null {
    const far = (p: HomePad) => Math.hypot(p.x - x, p.z - z);
    return homePads.reduce<HomePad | null>((best, p) => !best || far(p) < far(best) ? p : best, null);
}

export function roofPad(): HomePad | null {
    return homePads.find(p => p.roof) ?? null;
}

export function registerPadFinder(find: (x: number, z: number) => { x: number; z: number; y: number } | null) {
    padFinder = find;
}

export function findPadNear(x: number, z: number) {
    return padFinder ? padFinder(x, z) : null;
}

export function bookHeli(id: string): string {
    return service ? service.book(id) : 'There is no helicopter here.';
}

// The paint you can choose
export const HELI_PAINT: { key: keyof HeliPaint; label: string; colors: string[] }[] = [
    { key: 'body', label: 'Body', colors: ['#eceef0', '#141414', '#b3170e', '#1d3f8f', '#f2c014', '#8a8f96', '#e8610c', '#2f5d3a'] },
    { key: 'stripe', label: 'Stripe', colors: ['#162a5c', '#141414', '#d91f0f', '#f2f2f2', '#f2c014', '#2a8fd9', '#e8610c', '#8a8f96'] }
];

export function paintHeli(key: keyof HeliPaint, color: string) {
    settings.heli[key] = color;
    service?.repaint();
}

// The page in the menu
export function heliPageHtml(message = ''): string {
    const { problem } = service ? service.rows() : { problem: 'There is no helicopter here.' };
    const note = problem || message;
    const paint = HELI_PAINT.map(option => `
        <div class="menu-row">
            <div class="menu-label">${option.label}</div>
            <div class="swatches">
                ${option.colors.map(color => `<button class="swatch${settings.heli[option.key] === color ? ' selected' : ''}" data-action="heli-paint" data-part="${option.key}" data-color="${color}" style="background:${color}" aria-label="${option.label} ${color}"></button>`).join('')}
            </div>
        </div>`).join('');
    return `
        <div class="shop-header">
            <div class="shop-name">Your helicopter</div>
        </div>
        ${note ? `<div class="shop-message">${note}</div>` : ''}
        ${problem ? '' : `<div class="menu-section">
            <div class="shop-item">
                <div class="shop-item-text">
                    <div class="shop-item-name">Call it</div>
                    <div class="shop-item-description">It flies over from ${roofPad() ? 'your roof' : 'the heliport'} and lands near you. Fly it wherever you want: over the Matterhorn, to Italy, onto any summit. Land on level snow and press E to get out.</div>
                </div>
                <button class="shop-button buy" data-action="heli-go" data-heli="${RENT_ID}">CALL</button>
            </div>
            <div class="shop-item">
                <div class="shop-item-text">
                    <div class="shop-item-name">Rescue flight</div>
                    <div class="shop-item-description">A skier is hurt on a slope too steep to land on. Fly there, hold a steady hover while the rescuer goes down on the winch, winch them both up and fly them back to the heliport. Paid for how fast and how gently.</div>
                </div>
                <button class="shop-button buy" data-action="heli-go" data-heli="${RESCUE_ID}">FLY</button>
            </div></div>`}
        <div class="menu-section"><div class="menu-heading">PAINT</div>${paint}</div>
        ${avalancheHtml('heli')}`;
}
