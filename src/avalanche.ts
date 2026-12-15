import { career, formatChf, spend } from './career';
import { settings } from './settings';
import { freshSnow } from './weatherCycle';

// --------------------------------------------------
// AVALANCHE DANGER (see resort/resortAvalanche.ts for the slides)
// A danger level on the European scale, as the avalanche bulletin gives
// it: 1 LOW ... 5 VERY HIGH. Fresh snow raises it (weatherCycle.ts): a
// level for every ~15 cm that hasn't settled yet, one more in a storm.
// It comes down again over a couple of days as the snow settles. The higher it is, the
// more likely a steep powder slope breaks away under you.
//
// The avalanche kit (transceiver, shovel and probe) doesn't stop a
// slide, but if you're buried you're found and dug out in minutes,
// not found by the rescue helicopter much later.
// --------------------------------------------------

export const DANGER_NAMES = ['', 'LOW', 'MODERATE', 'CONSIDERABLE', 'HIGH', 'VERY HIGH'];
const DANGER_COLORS = ['', '#9bd25b', '#f6e548', '#f39c33', '#e53c2f', '#a3141b'];

export const KIT_ID = 'avalanche-kit';
export const KIT_PRICE = 390;
export const RESCUE_PRICE = 2500;       // the rescue helicopter, without a kit

// The level now: from the fresh snow and the weather
export function avalancheDanger(): number {
    const fresh = freshSnow();
    const w = settings.weather;
    const level = 1 + (fresh >= 3 || w !== 'clear' ? 1 : 0) + (fresh >= 15 ? 1 : 0) + (fresh >= 40 ? 1 : 0) + (w === 'blizzard' ? 1 : 0);
    return Math.max(1, Math.min(5, level));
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
