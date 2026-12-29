import { career, formatChf, saveCareer, spend } from './career';
import type { RGB } from './meshBuilder';

// --------------------------------------------------
// MAKING YOUR HOME YOURS
// Every home you own can be done up the way you like: the wood on the
// walls, the floor, the sofa's fabric, the duvet and the rug (free to
// change, as often as you like), and things to buy for it: a Christmas
// tree, plants, a trophy shelf that fills up with your race wins, a
// wall of your best photos from the photo book, a brass telescope, your
// skis on the wall and lanterns. Each home keeps its own look (in your
// career save). It's done on the home's page (O inside, or from the
// career page), and the room changes round you while you stand in it.
// --------------------------------------------------

export interface HomeLook {
    walls: string;
    floor: string;
    fabric: string;
    duvet: string;
    rug: string;
    bought: string[];               // decorations bought for this home
    hidden: string[];               // bought, but put away
    chosen?: boolean;               // you've picked something yourself (else: how the home came)
}

export type StylePart = 'walls' | 'floor' | 'fabric' | 'duvet' | 'rug';

export interface StyleChoice { id: string; name: string; color: RGB; second?: RGB }

export const STYLES: Record<StylePart, { label: string; choices: StyleChoice[] }> = {
    walls: { label: 'Walls', choices: [
        { id: 'pine', name: 'Arolla pine', color: [200, 150, 96] },
        { id: 'larch', name: 'Old larch', color: [68, 42, 26] },
        { id: 'white', name: 'Whitewashed', color: [226, 220, 208] },
        { id: 'grey', name: 'Grey-washed', color: [168, 164, 158] }
    ] },
    floor: { label: 'Floor', choices: [
        { id: 'oak', name: 'Oak', color: [150, 102, 62] },
        { id: 'walnut', name: 'Walnut', color: [92, 62, 40] },
        { id: 'ash', name: 'Pale ash', color: [204, 180, 142] },
        { id: 'smoked', name: 'Smoked oak', color: [72, 60, 52] }
    ] },
    fabric: { label: 'Sofa', choices: [
        { id: 'rust', name: 'Rust', color: [88, 46, 38] },
        { id: 'loden', name: 'Loden green', color: [58, 76, 52] },
        { id: 'navy', name: 'Navy', color: [36, 48, 80] },
        { id: 'cream', name: 'Cream', color: [206, 196, 176] },
        { id: 'charcoal', name: 'Charcoal', color: [52, 52, 56] }
    ] },
    duvet: { label: 'Duvet', choices: [
        { id: 'red', name: 'Red check', color: [182, 30, 36], second: [236, 233, 226] },
        { id: 'blue', name: 'Blue check', color: [36, 70, 140], second: [236, 233, 226] },
        { id: 'green', name: 'Green check', color: [40, 100, 60], second: [236, 233, 226] },
        { id: 'linen', name: 'White linen', color: [236, 233, 226], second: [236, 233, 226] },
        { id: 'wool', name: 'Grey wool', color: [120, 120, 124], second: [120, 120, 124] }
    ] },
    rug: { label: 'Rug', choices: [
        { id: 'red', name: 'Red wool', color: [150, 38, 34] },
        { id: 'cream', name: 'Cream', color: [220, 210, 190] },
        { id: 'navy', name: 'Navy', color: [40, 52, 90] },
        { id: 'sheep', name: 'Sheepskin', color: [236, 230, 216] }
    ] }
};

export interface Decoration { id: string; name: string; description: string; price: number }

export const DECORATIONS: Decoration[] = [
    { id: 'tree', name: 'Christmas tree', description: 'A real fir in the corner, with straw stars, red baubles and warm lights.', price: 350 },
    { id: 'plants', name: 'House plants', description: 'Green plants in clay pots by the windows.', price: 150 },
    { id: 'trophies', name: 'Trophy shelf', description: 'A shelf for your cups: one for every race you have won (gold), come second (silver) or third (bronze) in.', price: 600 },
    { id: 'photos', name: 'Photo wall', description: 'Your best pictures from the photo book, framed on the wall.', price: 300 },
    { id: 'telescope', name: 'Brass telescope', description: 'On a tripod by the window, for looking at the climbers on the Matterhorn.', price: 900 },
    { id: 'skis', name: 'Ski wall', description: 'Two pairs of skis mounted on the wall, in your own colours.', price: 450 },
    { id: 'lanterns', name: 'Lanterns', description: 'Candle lanterns glowing on the floor, for cosy evenings.', price: 120 }
];

// Things outside, round the house (homeOutside.ts): bought the same way
export const OUTSIDE: Decoration[] = [
    { id: 'eaves', name: 'Festive lights', description: 'Strings of warm lights all round the house under the eaves, bright after dark.', price: 400 },
    { id: 'door', name: 'Door lanterns and wreath', description: 'Two iron lanterns by the door and a fir wreath with a red bow.', price: 150 },
    { id: 'rack', name: 'Ski rack', description: 'A rack by the door with your skis in it, ready to go.', price: 200 },
    { id: 'snowman', name: 'Snowman', description: 'Three snowballs, a carrot, coal buttons and an old scarf, in front of the house.', price: 80 },
    { id: 'hottub', name: 'Wooden hot tub', description: 'A steaming larch-wood hot tub beside the house, for after a long day on the mountain.', price: 2500 },
    { id: 'helipad', name: 'Your own helipad', description: 'A landing pad near the house: call your helicopter (H) near home and it lands here.', price: 5000 }
];

const listeners: ((propertyId: string) => void)[] = [];
const changed = (propertyId: string) => listeners.forEach(l => l(propertyId));

// The room (homeInterior.ts) and the things outside (homeOutside.ts), built again when the look changes
export function onHomeChanged(handler: (propertyId: string) => void) {
    listeners.push(handler);
}

// How each home comes, until you choose for yourself (by the number in its
// id: the order they're listed in resort/resortProperties.ts)
const AS_BUILT: Record<string, [string, string, string, string, string]> = {
    'home-0': ['white', 'ash', 'navy', 'blue', 'cream'],            // studio flat
    'home-1': ['larch', 'oak', 'loden', 'red', 'sheep'],            // stadel
    'home-2': ['pine', 'oak', 'rust', 'red', 'red'],                // village chalet
    'home-3': ['pine', 'oak', 'loden', 'green', 'sheep'],           // ski-in ski-out chalet
    'home-4': ['white', 'walnut', 'navy', 'linen', 'navy'],         // apartment
    'home-5': ['larch', 'oak', 'rust', 'red', 'red'],               // mountain restaurant
    'home-6': ['pine', 'smoked', 'cream', 'wool', 'sheep'],         // chalet with Matterhorn view
    'home-7': ['grey', 'smoked', 'charcoal', 'linen', 'cream']      // penthouse
};
const PARTS: StylePart[] = ['walls', 'floor', 'fabric', 'duvet', 'rug'];
const FIRST_LOOK = ['pine', 'oak', 'rust', 'red', 'red'];           // (every home's, before each had its own)

// The penthouse has its own helipad on the roof (roofHelipad.ts): one by
// the house isn't sold for it, and one bought before is paid back
const hasRoofPad = (propertyId: string) => propertyId.startsWith('home-7-');

export function homeLook(propertyId: string): HomeLook {
    const all = (career.homes ??= {});
    const look = all[propertyId] ??= { walls: 'pine', floor: 'oak', fabric: 'rust', duvet: 'red', rug: 'red', bought: [], hidden: [] };
    if (!look.chosen) {
        const own = AS_BUILT[propertyId.split('-', 2).join('-')];
        if (own && PARTS.every((part, i) => look[part] === FIRST_LOOK[i])) PARTS.forEach((part, i) => { look[part] = own[i]; });
    }
    look.bought ??= [];
    look.hidden ??= [];
    if (hasRoofPad(propertyId) && look.bought.includes('helipad')) {
        look.bought = look.bought.filter(b => b !== 'helipad');
        career.chf += OUTSIDE.find(d => d.id === 'helipad')!.price;
    }
    return look;
}

export function styleChoice(look: HomeLook, part: StylePart): StyleChoice {
    const list = STYLES[part].choices;
    return list.find(c => c.id === look[part]) ?? list[0];
}

// Decorations bought and not put away
export function shows(look: HomeLook, id: string): boolean {
    return look.bought.includes(id) && !look.hidden.includes(id);
}

export function setHomeStyle(propertyId: string, part: StylePart, id: string): string {
    if (!STYLES[part]?.choices.some(c => c.id === id)) return '';
    const look = homeLook(propertyId);
    look[part] = id;
    look.chosen = true;
    saveCareer();
    changed(propertyId);
    return '';
}

// Buy a decoration, or (once bought) put it away / bring it out again
export function homeDecoration(propertyId: string, id: string): string {
    const deco = DECORATIONS.find(d => d.id === id) ?? OUTSIDE.find(d => d.id === id);
    if (!deco) return '';
    const look = homeLook(propertyId);
    if (!look.bought.includes(id)) {
        if (!spend(deco.price)) return `The ${deco.name.toLowerCase()} costs ${formatChf(deco.price)}: you have ${formatChf(career.chf)}.`;
        look.bought.push(id);
        saveCareer();
        changed(propertyId);
        return `${deco.name} bought.`;
    }
    look.hidden = look.hidden.includes(id) ? look.hidden.filter(h => h !== id) : [...look.hidden, id];
    saveCareer();
    changed(propertyId);
    return '';
}

const hex = (c: RGB) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;

// The section on an owned home's page
export function homeStyleHtml(propertyId: string): string {
    const look = homeLook(propertyId);
    const rows = (Object.keys(STYLES) as StylePart[]).map(part => `
        <div class="menu-row">
            <div class="menu-label">${STYLES[part].label}</div>
            <div class="swatches">
                ${STYLES[part].choices.map(c => {
                    const second = c.second && (c.second[0] !== c.color[0]) ? `background: repeating-conic-gradient(${hex(c.color)} 0 25%, ${hex(c.second)} 0 50%) 0 0 / 12px 12px` : `background: ${hex(c.color)}`;
                    return `<button class="swatch${look[part] === c.id ? ' selected' : ''}" data-action="home-style" data-part="${part}" data-value="${c.id}" style="${second}" title="${c.name}" aria-label="${STYLES[part].label}: ${c.name}"></button>`;
                }).join('')}
            </div>
        </div>`).join('');
    const item = (d: Decoration) => {
        const owned = look.bought.includes(d.id), out = shows(look, d.id);
        const button = owned
            ? `<button class="shop-button" data-action="home-deco" data-deco="${d.id}">${out ? 'PUT AWAY' : 'PUT OUT'}</button>`
            : `<button class="shop-button buy${career.chf < d.price ? ' poor' : ''}" data-action="home-deco" data-deco="${d.id}">${formatChf(d.price)}</button>`;
        return `
        <div class="shop-item">
            <div class="shop-item-text">
                <div class="shop-item-name">${d.name}${owned ? ' · YOURS' : ''}</div>
                <div class="shop-item-description">${d.description}</div>
            </div>
            ${button}
        </div>`;
    };
    const items = DECORATIONS.map(item).join('');
    const outside = OUTSIDE.filter(d => !(d.id === 'helipad' && hasRoofPad(propertyId))).map(item).join('');
    return `
        <div class="menu-section"><div class="menu-heading">MAKE IT YOURS</div>
            <div class="career-help">Free to change as often as you like. Walk in (ENTER at the door) to see it.</div>
            ${rows}
        </div>
        <div class="menu-section"><div class="menu-heading">DECORATIONS</div>${items}</div>
        <div class="menu-section"><div class="menu-heading">OUTSIDE</div>${outside}</div>`;
}
