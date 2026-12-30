import { career, formatChf, levelOf, notify, saveCareer, spend } from './career';
import { onRatingChange, ratingEffects } from './skierRating';
import { avalancheHtml } from './avalanche';

// --------------------------------------------------
// EQUIPMENT
// The gear you ski on, bought in the village's sports shops. You start
// on rental gear; better gear really does ski better:
//
//   SKIS    glide (less snow friction), grip (how fast you can turn) and
//           how much speed a clean carved turn gives you; and each kind
//           is good at its own thing: powder skis float in deep snow,
//           park skis spin faster and forgive a landing, touring skis
//           walk uphill quicker on skins. You keep every pair you get,
//           in your ski room (skiRoom.ts), each in your own design
//           (skiDesign.ts)
//   BOOTS   stiffer boots: the skis answer quicker (turning, carving)
//   SUIT    a tight race suit: less air resistance, above all in a tuck
//   POLES   lighter poles: a stronger push out of the start and on flats
//   WAX     fresh wax on the base: less friction, for some kilometres
//
// The physics (player.ts) multiplies its numbers by `gear` below.
// --------------------------------------------------

export type Slot = 'skis' | 'boots' | 'suit' | 'poles';

export interface Effects {
    friction: number;       // snow friction (lower = faster glide)
    turn: number;           // how fast you can turn
    carve: number;          // speed gained from clean carved turns
    tuckDrag: number;       // air resistance in a tuck
    uprightDrag: number;    // air resistance standing up
    push: number;           // pushing with the poles
    powder: number;         // how much deep snow holds you back (your POWDER rating)
    air: number;            // how fast you spin and flip in the air
    landing: number;        // how far off a landing can be before it's sketchy or a crash
    climb: number;          // walking uphill on climbing skins
}

// A pair of skis: its size and the design it comes in from the factory
export interface SkiSpec {
    kind: string;           // what sort of ski it is
    length: number;         // m
    waist: number;          // mm, under the boot
    base: string;           // the top sheet's colour
    accent: string;         // the pattern's colour
    pattern: string;        // see skiDesign.ts PATTERNS
}

// Skis you can't buy: you're given them for something you've done
export interface Unlock {
    short: string;          // on the shop and the ski room's list
    test: () => boolean;
}

export interface Item {
    id: string;
    slot: Slot;
    name: string;
    maker: string;
    description: string;
    price: number;          // CHF (0: the rental gear you start with)
    level: number;          // career level needed to buy it (sponsors' gear)
    effects: Partial<Effects>;
    ski?: SkiSpec;          // (skis only)
    unlock?: Unlock;
}

const racesWon = () => Object.values(career.races).filter(r => r.place === 1).length;

export interface Wax { id: string; name: string; description: string; price: number; friction: number; km: number }

// (the makers are invented)
export const ITEMS: Item[] = [
    // ---- skis ----
    { id: 'skis-rental', slot: 'skis', name: 'Rental skis', maker: 'Ski hire', description: 'Soft, forgiving, a bit slow. They do the job.', price: 0, level: 1, effects: {},
        ski: { kind: 'Rental', length: 1.6, waist: 76, base: '#c9ced6', accent: '#d43a2a', pattern: 'tip' } },
    { id: 'skis-allround', slot: 'skis', name: 'Allround 80', maker: 'Weisshorn', description: 'All-mountain skis: a better base and steel edges that hold on hard snow.', price: 450, level: 1, effects: { friction: 0.96, turn: 1.04, carve: 1.1 },
        ski: { kind: 'All-mountain', length: 1.7, waist: 80, base: '#2f6fe8', accent: '#f2f2f2', pattern: 'stripe' } },
    { id: 'skis-carve', slot: 'skis', name: 'Carve Pro 72', maker: 'Weisshorn', description: 'A narrow piste carver with a deep sidecut: tight, fast turns that give you speed.', price: 1200, level: 2, effects: { friction: 0.94, turn: 1.12, carve: 1.35 },
        ski: { kind: 'Piste carver', length: 1.65, waist: 72, base: '#e0352a', accent: '#141414', pattern: 'chevron' } },
    { id: 'skis-freeride', slot: 'skis', name: 'Freeride 108', maker: 'Weisshorn', description: 'Fat freeride skis with a rockered tip: they float on top of deep snow, but feel lazy and slow on a hard piste.', price: 1300, level: 2, effects: { powder: 0.55, friction: 0.97, turn: 0.95, carve: 0.92 },
        ski: { kind: 'Powder', length: 1.84, waist: 108, base: '#1f8a7a', accent: '#f2c014', pattern: 'tip' } },
    { id: 'skis-twin', slot: 'skis', name: 'Park Twin 90', maker: 'Furi', description: 'Soft twin-tips for the park: you spin faster, land switch, and get away with a sketchy landing. Not made for carving.', price: 950, level: 2, effects: { air: 1.2, landing: 1.3, friction: 0.98, carve: 0.92 },
        ski: { kind: 'Park', length: 1.75, waist: 90, base: '#8a2fb8', accent: '#2fbf6a', pattern: 'chevron' } },
    { id: 'skis-tour', slot: 'skis', name: 'Tour 86', maker: 'Riffel', description: 'Light touring skis: on climbing skins you walk uphill a third faster, and they still ski well off the piste.', price: 1100, level: 2, effects: { climb: 1.35, powder: 0.85, friction: 0.98, turn: 1.02 },
        ski: { kind: 'Touring', length: 1.72, waist: 86, base: '#f07c1e', accent: '#141414', pattern: 'stripe' } },
    { id: 'skis-sl', slot: 'skis', name: 'Slalom SL 165', maker: 'Hörnli Racing', description: 'World Cup slalom skis, a 13 m radius: quick as anything from gate to gate, nervous when it runs fast.', price: 2200, level: 3, effects: { friction: 0.92, turn: 1.24, carve: 1.38 },
        ski: { kind: 'Slalom race', length: 1.65, waist: 66, base: '#f2f2f2', accent: '#d91f0f', pattern: 'split' } },
    { id: 'skis-gs', slot: 'skis', name: 'GS Race 188', maker: 'Hörnli Racing', description: 'Long-radius race skis for giant slalom: stable at speed, sintered race base.', price: 2800, level: 4, effects: { friction: 0.9, turn: 1.08, carve: 1.5 },
        ski: { kind: 'Giant slalom race', length: 1.88, waist: 68, base: '#f2b814', accent: '#141414', pattern: 'twin' } },
    { id: 'skis-speed', slot: 'skis', name: 'Speed 215', maker: 'Hörnli Racing', description: 'Downhill skis: very long, very fast, very hard to turn. For Super-G and downhill.', price: 4800, level: 6, effects: { friction: 0.85, turn: 0.95, carve: 1.15, tuckDrag: 0.97 },
        ski: { kind: 'Downhill race', length: 2.15, waist: 66, base: '#151515', accent: '#f2b814', pattern: 'fade' } },
    { id: 'skis-champion', slot: 'skis', name: 'Champion GS', maker: 'Hörnli Racing', description: 'Gold-edition giant slalom skis, made only for skiers who win five races at Zermatt. The best race skis there are.', price: 0, level: 1, effects: { friction: 0.88, turn: 1.1, carve: 1.55 },
        ski: { kind: 'Trophy', length: 1.88, waist: 68, base: '#c9a227', accent: '#141414', pattern: 'fade' },
        unlock: { short: 'WIN 5 RACES', test: () => racesWon() >= 5 } },
    { id: 'skis-hickory', slot: 'skis', name: 'Hickory 1935', maker: 'Zermatt guides', description: 'Solid hickory skis like Zermatt\'s first ski teachers had, steel edges screwed on: the mountain guides\' present for climbing the Matterhorn. Slow, but what a feeling.', price: 0, level: 1, effects: { friction: 1.05, turn: 0.9, carve: 0.85 },
        ski: { kind: 'Vintage', length: 2.0, waist: 75, base: '#9a6434', accent: '#3a2416', pattern: 'wood' },
        unlock: { short: 'CLIMB THE MATTERHORN', test: () => (career.matterhorn ?? 0) >= 1 } },
    // ---- boots ----
    { id: 'boots-rental', slot: 'boots', name: 'Rental boots', maker: 'Ski hire', description: 'Soft and roomy. Comfortable, but the skis answer late.', price: 0, level: 1, effects: {} },
    { id: 'boots-sport', slot: 'boots', name: 'Sport 100', maker: 'Monte Rosa', description: 'Your own fitted boots: a firmer flex, a quicker edge.', price: 300, level: 1, effects: { turn: 1.05, carve: 1.05 } },
    { id: 'boots-race', slot: 'boots', name: 'Race 130', maker: 'Monte Rosa', description: 'Stiff race boots with a narrow last: every movement goes into the skis.', price: 900, level: 3, effects: { turn: 1.1, carve: 1.12 } },
    { id: 'boots-plug', slot: 'boots', name: 'WC Plug 150', maker: 'Monte Rosa', description: 'World Cup "plug" boots, ground to your feet. Painful. Fast.', price: 2200, level: 6, effects: { turn: 1.15, carve: 1.2 } },
    // ---- suits ----
    { id: 'suit-jacket', slot: 'suit', name: 'Ski jacket and pants', maker: 'Your own', description: 'Warm and baggy: the wind catches it.', price: 0, level: 1, effects: {} },
    { id: 'suit-softshell', slot: 'suit', name: 'Training softshell', maker: 'Gorner', description: 'A close-fitting training outfit: less flapping in the wind.', price: 350, level: 1, effects: { tuckDrag: 0.95, uprightDrag: 0.95 } },
    { id: 'suit-gs', slot: 'suit', name: 'GS race suit', maker: 'Gorner', description: 'A one-piece race suit with padding for the gates.', price: 1100, level: 3, effects: { tuckDrag: 0.9, uprightDrag: 0.9 } },
    { id: 'suit-speed', slot: 'suit', name: 'Downhill speed suit', maker: 'Gorner', description: 'Airtight, wind-tunnel tested. In a tuck the air slides round you.', price: 2600, level: 5, effects: { tuckDrag: 0.82, uprightDrag: 0.88 } },
    // ---- poles ----
    { id: 'poles-rental', slot: 'poles', name: 'Rental poles', maker: 'Ski hire', description: 'Heavy steel poles.', price: 0, level: 1, effects: {} },
    { id: 'poles-alu', slot: 'poles', name: 'Alu 16', maker: 'Riffel', description: 'Light aluminium poles: a stronger push on the flats.', price: 90, level: 1, effects: { push: 1.15 } },
    { id: 'poles-carbon', slot: 'poles', name: 'Carbon', maker: 'Riffel', description: 'Carbon poles: very light, for a powerful start.', price: 320, level: 2, effects: { push: 1.3 } },
    { id: 'poles-speed', slot: 'poles', name: 'Speed curved', maker: 'Riffel', description: 'Bent to fit round your body in a tuck, for downhill.', price: 650, level: 5, effects: { push: 1.3, tuckDrag: 0.97 } }
];

export const WAXES: Wax[] = [
    { id: 'wax-universal', name: 'Universal wax', description: 'Hot wax for all snow. Lasts about 20 km.', price: 30, friction: 0.95, km: 20 },
    { id: 'wax-race', name: 'Race wax', description: 'Fluorine-free race wax, scraped and brushed by the shop. Lasts about 12 km.', price: 90, friction: 0.9, km: 12 }
];

export const SLOTS: { slot: Slot; label: string }[] = [
    { slot: 'skis', label: 'SKIS' }, { slot: 'boots', label: 'BOOTS' }, { slot: 'suit', label: 'SUIT' }, { slot: 'poles', label: 'POLES' }
];

// ---------- WHAT YOU OWN AND WEAR ----------

export function owns(id: string): boolean {
    const item = ITEMS.find(i => i.id === id);
    if (!item) return false;
    if (item.unlock) return item.unlock.test();
    return item.price === 0 || career.owned.equipment.includes(id);
}

export function equippedItem(slot: Slot): Item {
    const id = career.equipped[slot];
    return ITEMS.find(i => i.id === id && i.slot === slot && owns(id)) ?? ITEMS.find(i => i.slot === slot && i.price === 0)!;
}

// The multipliers the physics uses (worked out again when gear changes)
export const gear: Effects = { friction: 1, turn: 1, carve: 1, tuckDrag: 1, uprightDrag: 1, push: 1, powder: 1, air: 1, landing: 1, climb: 1 };

// The Run of the Day: everyone on standard skis, whatever they own
let standard = false;
export function useStandardGear(on: boolean) {
    if (standard === on) return;
    standard = on;
    refreshGear();
}

export function refreshGear() {
    const total: Effects = { friction: 1, turn: 1, carve: 1, tuckDrag: 1, uprightDrag: 1, push: 1, powder: 1, air: 1, landing: 1, climb: 1 };
    if (standard) { Object.assign(gear, total); return; }
    for (const { slot } of SLOTS) {
        const effects = equippedItem(slot).effects;
        for (const key of Object.keys(effects) as (keyof Effects)[]) total[key] *= effects[key]!;
    }
    // ...and how good a skier you are (skierRating.ts)
    const skill = ratingEffects();
    for (const key of Object.keys(skill) as (keyof typeof skill)[]) total[key] *= skill[key];
    Object.assign(gear, total);
}

// Snow friction right now: the skis, and the wax while it lasts
export function waxFriction(): number {
    if (standard || career.wax.km <= 0) return 1;
    return WAXES.find(w => w.id === career.wax.id)?.friction ?? 1;
}

// ---------- BUYING ----------

export type ShopResult = { ok: true; message: string } | { ok: false; message: string };

export function buyItem(id: string): ShopResult {
    const item = ITEMS.find(i => i.id === id);
    if (!item) return { ok: false, message: 'Not sold here.' };
    if (owns(id)) return { ok: false, message: 'You already own it.' };
    if (item.unlock) return { ok: false, message: `Not for sale: ${item.unlock.short.toLowerCase()} to get them.` };
    if (levelOf(career.reputation).level < item.level) return { ok: false, message: `Reach level ${item.level} first.` };
    if (!spend(item.price)) return { ok: false, message: `Not enough money: it costs ${formatChf(item.price)}.` };
    career.owned.equipment.push(id);
    equipItem(id);
    return { ok: true, message: `Bought: ${item.name}. You're wearing it now.` };
}

export function equipItem(id: string) {
    const item = ITEMS.find(i => i.id === id);
    if (!item || !owns(id)) return;
    career.equipped[item.slot] = id;
    refreshGear();
    saveCareer();
    if (item.slot === 'skis') for (const listener of skiListeners) listener();
}

// The skis you're on changed (or their design): skiDesign.ts paints them
const skiListeners: (() => void)[] = [];
export function onSkisChanged(listener: () => void) {
    skiListeners.push(listener);
}

// ---------- CHANGING SKIS ----------
// From the ski room, anywhere, as long as you've stopped (not in a race,
// in the air or on a lift: resortGame.ts says when not)
let swapProblem: () => string | null = () => null;
export function setSkiSwapCheck(check: () => string | null) {
    swapProblem = check;
}
export function skiSwapProblem(): string | null {
    return swapProblem();
}

// Every pair of skis, in the order the ski room's rack holds them
export function allSkis(): Item[] {
    return ITEMS.filter(i => i.slot === 'skis');
}

export function buyWax(id: string): ShopResult {
    const wax = WAXES.find(w => w.id === id);
    if (!wax) return { ok: false, message: 'Not sold here.' };
    if (!spend(wax.price)) return { ok: false, message: `Not enough money: it costs ${formatChf(wax.price)}.` };
    career.wax = { id, km: wax.km };
    saveCareer();
    return { ok: true, message: `${wax.name} on your skis: good for ${wax.km} km.` };
}

// ---------- ON THE MENU PAGES ----------

// How an item compares with rental gear, as short labels
function effectLabels(effects: Partial<Effects>): string[] {
    const labels: string[] = [];
    const percent = (value: number, better: 'lower' | 'higher') => {
        const gain = better === 'lower' ? (1 - value) * 100 : (value - 1) * 100;
        return `${gain >= 0 ? '+' : '−'}${Math.abs(Math.round(gain))}%`;
    };
    if (effects.friction) labels.push(`GLIDE ${percent(effects.friction, 'lower')}`);
    if (effects.turn) labels.push(`TURNING ${percent(effects.turn, 'higher')}`);
    if (effects.carve) labels.push(`CARVING ${percent(effects.carve, 'higher')}`);
    if (effects.tuckDrag) labels.push(`TUCK AERO ${percent(effects.tuckDrag, 'lower')}`);
    if (effects.uprightDrag) labels.push(`AERO ${percent(effects.uprightDrag, 'lower')}`);
    if (effects.push) labels.push(`PUSH ${percent(effects.push, 'higher')}`);
    if (effects.powder) labels.push(`POWDER ${percent(effects.powder, 'lower')}`);
    if (effects.air) labels.push(`SPINS ${percent(effects.air, 'higher')}`);
    if (effects.landing) labels.push(`LANDINGS ${percent(effects.landing, 'higher')}`);
    if (effects.climb) labels.push(`UPHILL ${percent(effects.climb, 'higher')}`);
    return labels;
}
export { effectLabels };

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

// The shop page: everything for sale, with what you own and wear
export function shopPageHtml(shopName: string, message = ''): string {
    const level = levelOf(career.reputation).level;
    const sections = SLOTS.map(({ slot, label }) => {
        const worn = equippedItem(slot).id;
        const list = ITEMS.filter(i => i.slot === slot);
        // (gear above your level: in one line at the end, behind a click)
        const later = list.filter(i => !owns(i.id) && !i.unlock && level < i.level);
        const row = (item: Item) => {
            const have = owns(item.id);
            const locked = !have && (level < item.level || !!item.unlock);
            const button = item.id === worn
                ? '<span class="shop-worn">WEARING</span>'
                : have
                    ? `<button class="shop-button" data-action="equip" data-item="${item.id}">WEAR</button>`
                    : item.unlock
                        ? `<span class="shop-locked">${item.unlock.short}</span>`
                    : locked
                        ? `<span class="shop-locked">LEVEL ${item.level}</span>`
                        : `<button class="shop-button buy${career.chf < item.price ? ' poor' : ''}" data-action="buy" data-item="${item.id}">${formatChf(item.price)}</button>`;
            const effects = effectLabels(item.effects).map(l => `<span>${l}</span>`).join('');
            return `
                <div class="shop-item${item.id === worn ? ' worn' : ''}${locked ? ' locked' : ''}">
                    <div class="shop-item-text">
                        <div class="shop-item-name">${escape(item.name)} <small>${escape(item.maker)}</small></div>
                        <div class="shop-item-description">${escape(item.description)}</div>
                        <div class="shop-effects">${effects || '<span class="plain">STANDARD</span>'}</div>
                    </div>
                    ${button}
                </div>`;
        };
        const rows = list.filter(i => !later.includes(i)).map(row).join('');
        const more = later.length ? `<details class="shop-later"><summary>${later.length} MORE AT HIGHER LEVELS</summary>${later.map(row).join('')}</details>` : '';
        return `<div class="menu-section"><div class="menu-heading">${label} <span class="daily-left">${escape(equippedItem(slot).name).toUpperCase()}</span></div>${rows}${more}</div>`;
    }).join('');
    const waxRows = WAXES.map(wax => `
        <div class="shop-item">
            <div class="shop-item-text">
                <div class="shop-item-name">${escape(wax.name)}</div>
                <div class="shop-item-description">${escape(wax.description)}</div>
                <div class="shop-effects"><span>GLIDE +${Math.round((1 - wax.friction) * 100)}%</span></div>
            </div>
            <button class="shop-button buy${career.chf < wax.price ? ' poor' : ''}" data-action="wax" data-item="${wax.id}">${formatChf(wax.price)}</button>
        </div>`).join('');
    const currentWax = career.wax.km > 0 ? `${WAXES.find(w => w.id === career.wax.id)?.name ?? 'Wax'} · ${career.wax.km.toFixed(1)} km left` : 'No wax on your skis';
    return `
        <div class="shop-header">
            <div class="shop-name">${escape(shopName)}</div>
            <div class="shop-money">${formatChf(career.chf)}</div>
        </div>
        ${message ? `<div class="shop-message">${escape(message)}</div>` : ''}
        ${sections}
        <div class="menu-section">
            <div class="menu-heading">SKI SERVICE · WAX</div>
            <div class="career-help">${currentWax}</div>
            ${waxRows}
        </div>
        ${avalancheHtml('shop')}`;
}

// For the career page: what you ski on
export function gearSummaryHtml(): string {
    const rows = SLOTS.map(({ slot, label }) => {
        const item = equippedItem(slot);
        return `<div class="menu-row"><div class="menu-label">${label}</div><div class="career-value">${escape(item.name)}</div></div>`;
    }).join('');
    const wax = career.wax.km > 0 ? `${WAXES.find(w => w.id === career.wax.id)?.name ?? 'Wax'} (${career.wax.km.toFixed(1)} km)` : 'None';
    return `
        <div class="menu-section">
            <div class="menu-heading">YOUR GEAR</div>
            ${rows}
            <div class="menu-row"><div class="menu-label">WAX</div><div class="career-value">${wax}</div></div>
            <div class="career-help">Buy better gear in the village's sports shops: zoom in on the piste map (M) to find them, walk up to one and press ENTER.</div>
        </div>`;
}

refreshGear();
onRatingChange(refreshGear, notify);
