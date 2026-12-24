import { career, earn, formatChf, levelOf, saveCareer, spend } from './career';
import { homeStyleHtml } from './homeStyle';

// --------------------------------------------------
// PROPERTIES
// Real buildings of the resort you can buy, from a little studio flat
// to a penthouse (the resort picks them: see resort/resortProperties.ts).
// A "for sale" sign stands outside each; walk up and press ENTER.
//
// What a property gives you:
//   RENT          every few minutes of play your properties pay you
//   FAST TRAVEL   click it on the piste map (M) to go there
//   A HOME        make it your home: the game starts there, and
//                 "restart run" (R) brings you back to it
// --------------------------------------------------

const RENT_EVERY = 300;             // seconds of play between rent payments

export interface Property {
    id: string;
    kind: string;                   // e.g. 'VILLAGE CHALET'
    name: string;                   // e.g. 'Chalet Arvenholz'
    where: string;                  // the street or the area
    description: string;
    price: number;                  // CHF
    rent: number;                   // CHF each RENT_EVERY seconds
    level: number;                  // career level needed to buy it
    area: number;                   // m² of floor (all storeys)
    altitude: number;               // metres
    x: number; z: number;           // the door (where you stand to look at it)
    heading: number;                // facing the house
}

let list: Property[] = [];
let travel: (property: Property) => void = () => {};
let changed: () => void = () => {};

// The resort hands over its properties, how to get to one, and what to
// do when one is bought (the sign outside changes)
export function registerProperties(properties: Property[], goTo: (property: Property) => void, onChange: () => void) {
    list = properties;
    travel = goTo;
    changed = onChange;
}

export function allProperties(): Property[] {
    return list;
}

export function ownsProperty(id: string): boolean {
    return career.owned.properties.includes(id);
}

export function homeProperty(): Property | null {
    return list.find(p => p.id === career.home && ownsProperty(p.id)) ?? null;
}

export function goToProperty(id: string) {
    const property = list.find(p => p.id === id);
    if (property) travel(property);
}

// ---------- BUYING ----------

export function buyProperty(id: string): string {
    const property = list.find(p => p.id === id);
    if (!property) return 'Not for sale.';
    if (ownsProperty(id)) return 'It is already yours.';
    if (levelOf(career.reputation).level < property.level) return `The agent only sells it to well-known skiers: reach level ${property.level} first.`;
    if (!spend(property.price)) return `Not enough money: it costs ${formatChf(property.price)}.`;
    career.owned.properties.push(id);
    // (your first home becomes your home)
    if (!career.home) career.home = id;
    saveCareer();
    earn(0, Math.round(property.price / 40), `BOUGHT: ${property.kind}`);
    changed();
    return `Congratulations! ${property.name} is yours. It pays ${formatChf(property.rent)} rent every ${RENT_EVERY / 60} minutes.`;
}

export function makeHome(id: string): string {
    const property = list.find(p => p.id === id);
    if (!property || !ownsProperty(id)) return '';
    career.home = id;
    saveCareer();
    return `${property.name} is now your home: you start here, and R brings you back.`;
}

// ---------- RENT ----------

let rentTimer = 0;

// Every frame of play: the rent comes in every RENT_EVERY seconds
export function updateRent(dt: number) {
    const mine = list.filter(p => ownsProperty(p.id));
    if (!mine.length) return;
    rentTimer += dt;
    if (rentTimer < RENT_EVERY) return;
    rentTimer = 0;
    const total = mine.reduce((sum, p) => sum + p.rent, 0);
    earn(total, 0, mine.length === 1 ? 'RENT FROM YOUR PROPERTY' : `RENT FROM YOUR ${mine.length} PROPERTIES`);
}

// ---------- ON THE MENU PAGES ----------

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

// One property: what it is, what it gives you, and buying it
export function propertyPageHtml(id: string, message = ''): string {
    const p = list.find(q => q.id === id);
    if (!p) return '';
    const mine = ownsProperty(id);
    const level = levelOf(career.reputation).level;
    const fact = (label: string, value: string) => `<div class="menu-row"><div class="menu-label">${label}</div><div class="career-value">${value}</div></div>`;
    let action: string;
    if (mine) {
        action = career.home === id
            ? '<div class="property-status">YOURS · YOUR HOME</div>'
            : `<div class="property-status">YOURS</div><button class="menu-button primary" data-action="home-property" data-property="${id}">MAKE THIS MY HOME</button>`;
    } else if (level < p.level) {
        action = `<div class="property-status locked">REACH LEVEL ${p.level} TO BUY</div>`;
    } else {
        action = `<button class="menu-button primary${career.chf < p.price ? ' poor' : ''}" data-action="buy-property" data-property="${id}">BUY FOR ${formatChf(p.price)}</button>
            <div class="career-help">You have ${formatChf(career.chf)}.</div>`;
    }
    return `
        <div class="property-card">
            <div class="property-kind">${escape(p.kind)}</div>
            <div class="property-name">${escape(p.name)}</div>
            <div class="property-where">${escape(p.where)}</div>
            <div class="property-price">${formatChf(p.price)}</div>
        </div>
        ${message ? `<div class="shop-message">${escape(message)}</div>` : ''}
        <div class="menu-section">
            <div class="career-help">${escape(p.description)}</div>
            ${fact('Living space', `${Math.round(p.area)} m²`)}
            ${fact('Altitude', `${Math.round(p.altitude).toLocaleString('en')} m`)}
            ${fact('Rent', `${formatChf(p.rent)} every ${RENT_EVERY / 60} min`)}
            ${fact('Fast travel', 'Click it on the piste map (M)')}
            ${fact('Home', 'Start here; R brings you back')}
        </div>
        <div class="menu-section">${action}</div>
        ${mine ? homeStyleHtml(id) : ''}`;
}

// For the career page: every property, and the ones you own
export function propertiesSummaryHtml(): string {
    if (!list.length) return '';
    const level = levelOf(career.reputation).level;
    const rows = list.map(p => {
        const mine = ownsProperty(p.id);
        const locked = !mine && level < p.level;
        const right = `<div class="race-result">${mine ? 'YOURS' : locked ? `LEVEL ${p.level}` : formatChf(p.price)}</div>
                <button class="race-go" data-action="go-property" data-property="${p.id}">GO</button>`;
        return `
            <div class="race-row${locked ? ' locked' : ''}">
                <div class="property-dot${mine ? ' mine' : ''}${career.home === p.id && mine ? ' home' : ''}"></div>
                <div class="race-text">
                    <div class="race-title">${escape(p.kind)}${career.home === p.id && mine ? ' · HOME' : ''}</div>
                    <div class="race-name">${escape(p.name)}</div>
                    <div class="race-detail">${escape(p.where)} · rent ${formatChf(p.rent)}</div>
                </div>
                ${right}
            </div>`;
    }).join('');
    const mine = list.filter(p => ownsProperty(p.id));
    const rent = mine.reduce((sum, p) => sum + p.rent, 0);
    return `
        <div class="menu-section">
            <div class="menu-heading">PROPERTIES</div>
            <div class="career-help">${mine.length ? `You own ${mine.length} of ${list.length}: ${formatChf(rent)} rent every ${RENT_EVERY / 60} minutes.` : 'Buy a place of your own: press GO to go to one (or click its house symbol on the piste map), then stand by the red FOR SALE sign and press ENTER.'}</div>
            ${rows}
        </div>`;
}
