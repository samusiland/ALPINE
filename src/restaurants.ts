import { career, earn, formatChf, saveCareer, spend } from './career';

// --------------------------------------------------
// MOUNTAIN RESTAURANTS (see resort/resortRestaurants.ts for where they are)
// The real mountain restaurants and huts: Chez Vrony, Findlerhof, Zum
// See, Adler Hitta, Fluhalp, the rifugi on the Italian side... Stop at
// one (ENTER at its door) for a break: the first time you find each one
// earns reputation (the huts far off the pistes more). Eat something and
// you're full of energy for a while: stronger pushes on the flats and a
// quicker walk.
// --------------------------------------------------

export interface Restaurant {
    id: string;
    name: string;
    hut: boolean;               // a mountain hut (SAC hut, rifugio): far from the pistes
    altitude: number;
    italian: boolean;           // on the Cervinia side of the border
}

interface Dish { id: string; name: string; what: string; price: number; minutes: number }

// What's on the menu: the local food on each side of the border
const SWISS: Dish[] = [
    { id: 'roesti', name: 'Rösti with fried egg', what: 'Crispy grated potatoes, the mountain classic', price: 26, minutes: 12 },
    { id: 'kaeseschnitte', name: 'Käseschnitte', what: 'Bread soaked in white wine, under melted Valais raclette cheese', price: 24, minutes: 12 },
    { id: 'gerstensuppe', name: 'Gerstensuppe', what: 'Graubünden barley soup with smoked ham', price: 14, minutes: 8 },
    { id: 'walliser', name: 'Walliser Teller', what: 'Air-dried beef, ham, mountain cheese and rye bread', price: 32, minutes: 10 },
    { id: 'strudel', name: 'Apple strudel', what: 'With warm vanilla sauce', price: 12, minutes: 6 },
    { id: 'chocolate', name: 'Hot chocolate', what: 'With whipped cream, on the terrace in the sun', price: 7, minutes: 4 }
];
const ITALIAN: Dish[] = [
    { id: 'polenta', name: 'Polenta concia', what: 'Polenta with melted fontina and butter', price: 22, minutes: 12 },
    { id: 'fonduta', name: 'Fonduta valdostana', what: 'Fontina fondue from the Aosta Valley', price: 28, minutes: 12 },
    { id: 'spezzatino', name: 'Polenta e spezzatino', what: 'Slow-cooked beef stew on polenta', price: 26, minutes: 12 },
    { id: 'zuppa', name: 'Zuppa valpellinentze', what: 'Cabbage, bread and fontina soup, baked', price: 16, minutes: 8 },
    { id: 'tiramisu', name: 'Tiramisù', what: 'Made in the hut kitchen', price: 9, minutes: 6 },
    { id: 'cioccolata', name: 'Cioccolata calda', what: 'Thick Italian hot chocolate', price: 6, minutes: 4 }
];

let total = 0;
let current: Restaurant | null = null;
let fedUntil = 0;                   // (performance.now(): full of energy until then)

export function registerRestaurants(count: number) {
    total = count;
}

function found(): string[] {
    return (career.restaurants ??= []);
}

// You're at one: the first time, it's a discovery. Returns the page's message.
export function enterRestaurant(r: Restaurant): string {
    current = r;
    if (found().includes(r.id)) return '';
    found().push(r.id);
    const reputation = r.hut ? 60 : 20 + Math.round(Math.max(0, r.altitude - 1700) / 100);
    earn(0, reputation, `FOUND: ${r.name.toUpperCase()}`);
    saveCareer();
    return `First visit! +${reputation} reputation. You've found ${found().length} of ${total} mountain restaurants and huts.`;
}

// 0..1: how much energy food still gives you (it wears off at the end)
export function energy(): number {
    const left = (fedUntil - performance.now()) / 1000;
    return left <= 0 ? 0 : Math.min(1, left / 60);
}

export function orderDish(id: string): string {
    const r = current;
    if (!r) return '';
    const dish = (r.italian ? ITALIAN : SWISS).find(d => d.id === id);
    if (!dish) return '';
    if (!spend(dish.price)) return `Not enough money: it costs ${formatChf(dish.price)}.`;
    fedUntil = Math.max(fedUntil, performance.now()) + dish.minutes * 60 * 1000;
    const left = Math.round((fedUntil - performance.now()) / 60000);
    return `${dish.name}: delicious. Full of energy for ${left} minutes: stronger pushes on the flats, a quicker walk.`;
}

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

export function restaurantPageHtml(message = ''): string {
    const r = current;
    if (!r) return '';
    const dishes = (r.italian ? ITALIAN : SWISS).map(d => `
        <div class="shop-item">
            <div class="shop-item-text">
                <div class="shop-item-name">${escape(d.name)}</div>
                <div class="shop-item-description">${escape(d.what)}</div>
                <div class="shop-effects"><span>ENERGY ${d.minutes} MIN</span></div>
            </div>
            <button class="shop-button buy${career.chf < d.price ? ' poor' : ''}" data-action="order" data-dish="${d.id}">${formatChf(d.price)}</button>
        </div>`).join('');
    const fed = energy() > 0 ? `<div class="career-help">You're full of energy for another ${Math.ceil((fedUntil - performance.now()) / 60000)} minutes.</div>` : '';
    return `
        <div class="shop-header">
            <div class="shop-name">${escape(r.name)}</div>
            <div class="shop-money">${formatChf(career.chf)}</div>
        </div>
        ${message ? `<div class="shop-message">${escape(message)}</div>` : ''}
        <div class="shop-item-description">${r.hut ? 'Mountain hut' : 'Mountain restaurant'} · ${r.altitude.toLocaleString('en-GB')} m · ${r.italian ? 'Cervinia side' : 'Zermatt side'}</div>
        ${fed}
        <div class="menu-section"><div class="menu-heading">${r.italian ? 'MENÙ' : 'SPEISEKARTE'}</div>${dishes}</div>`;
}

// For the career page
export function restaurantsSummaryHtml(): string {
    if (!total) return '';
    return `
        <div class="menu-section">
            <div class="menu-heading">MOUNTAIN RESTAURANTS</div>
            <div class="menu-row"><div class="menu-label">FOUND</div><div class="career-value">${found().length} / ${total}</div></div>
            <div class="career-help">Stop at the mountain restaurants and huts (ENTER at the door): each one you find earns reputation, the huts far off the pistes most.</div>
        </div>`;
}
