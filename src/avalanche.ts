import { career, formatChf, spend } from './career';
import { settings } from './settings';

// --------------------------------------------------
// AVALANCHE DANGER (see resort/resortAvalanche.ts for the slides)
// Every day has a danger level on the European scale, as the avalanche
// bulletin gives it: 1 LOW ... 5 VERY HIGH. Fresh snow raises it: it's
// higher while it snows, highest in a blizzard. The higher it is, the
// more likely a steep powder slope breaks away under you.
//
// The avalanche kit (transceiver, shovel and probe) doesn't stop a
// slide, but if you're buried you're found and dug out in minutes,
// not found by the rescue helicopter much later.
// --------------------------------------------------

export const DANGER_NAMES = ['', 'LOW', 'MODERATE', 'CONSIDERABLE', 'HIGH', 'VERY HIGH'];
const DANGER_COLORS = ['', '#9bd25b', '#f6e548', '#f39c33', '#e53c2f', '#a3141b'];
const BASE: Record<string, number> = { clear: 2, cloudy: 2, snowing: 3, blizzard: 4 };

export const KIT_ID = 'avalanche-kit';
export const KIT_PRICE = 390;
export const RESCUE_PRICE = 2500;       // the rescue helicopter, without a kit

// Today's level: the weather's, and one higher on some days (a day's
// bulletin doesn't change while you play)
export function avalancheDanger(): number {
    const now = new Date();
    const day = now.getFullYear() * 400 + now.getMonth() * 32 + now.getDate();
    const extra = ((day * 2654435761) >>> 0) % 3 === 0 ? 1 : 0;
    return Math.min(5, (BASE[settings.weather] ?? 2) + extra);
}

export function dangerLabel(level = avalancheDanger()): string {
    return `${level} · ${DANGER_NAMES[level]}`;
}

export function hasKit(): boolean {
    return career.owned.equipment.includes(KIT_ID);
}

export function buyKit(): string {
    if (hasKit()) return 'You already have an avalanche kit.';
    if (!spend(KIT_PRICE)) return `Not enough money: the kit costs ${formatChf(KIT_PRICE)}.`;
    career.owned.equipment.push(KIT_ID);
    return 'Bought: avalanche kit. The transceiver is on, under your jacket.';
}

// For the heli page and the sports shops: today's danger, and the kit
export function avalancheHtml(page: 'shop' | 'heli'): string {
    const level = avalancheDanger();
    const kit = hasKit()
        ? '<span class="shop-worn">YOU HAVE ONE</span>'
        : `<button class="shop-button buy${career.chf < KIT_PRICE ? ' poor' : ''}" data-action="kit-${page}">${formatChf(KIT_PRICE)}</button>`;
    return `
        <div class="menu-section">
            <div class="menu-heading">AVALANCHE SAFETY</div>
            <div class="shop-item">
                <div class="shop-item-text">
                    <div class="shop-item-name">Avalanche danger today <span style="display:inline-block;margin-left:6px;padding:1px 7px;border-radius:3px;background:${DANGER_COLORS[level]};color:${level >= 4 ? '#fff' : '#111'};font-size:0.85em">${dangerLabel(level)}</span></div>
                    <div class="shop-item-description">Steep powder slopes (over 30°) off the pistes can break away under you. More likely when it's snowing, and if you land a big jump on them. If one goes: ski out to the side, fast.</div>
                </div>
            </div>
            <div class="shop-item">
                <div class="shop-item-text">
                    <div class="shop-item-name">Avalanche kit <small>Transceiver · shovel · probe</small></div>
                    <div class="shop-item-description">If you're buried, your transceiver's signal leads rescuers straight to you: you're dug out in minutes. Without one, the rescue helicopter has to search (${formatChf(RESCUE_PRICE)}).</div>
                </div>
                ${kit}
            </div>
        </div>`;
}
