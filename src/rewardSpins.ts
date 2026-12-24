import { career, earn, formatChf, registerRating, saveCareer, refreshBadge } from './career';
import { ITEMS, WAXES, refreshGear } from './equipment';
import { ATTRIBUTES, addPoints, attributeValue, type Attribute } from './skierRating';
import { playTrickChime } from './audio';

// --------------------------------------------------
// REWARD SPINS
// As in an open-world racing game's wheelspins: you earn a spin for
// every career level, for every speed trap or jump zone you take to
// three stars, and for a skill chain of 10,000 or more. A spin rolls a
// reel of prizes that slows down and stops on one: money, reputation,
// race wax, points for your skier rating, or a piece of gear you don't
// own yet. The rarer the colour, the better the prize.
// --------------------------------------------------

type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

interface Prize { rarity: Rarity; title: string; detail: string; give: () => void }

const WEIGHTS: [Rarity, number][] = [['common', 55], ['rare', 30], ['epic', 12], ['legendary', 3]];
const RARITY_NAMES: Record<Rarity, string> = { common: 'COMMON', rare: 'RARE', epic: 'EPIC', legendary: 'LEGENDARY' };
const CARDS = 46;               // on the reel
const WINNER = 39;              // the card it stops on
const CARD_W = 150, GAP = 10;
const SPIN_SECONDS = 6.5;

export const BIG_CHAIN = 10000;     // a skill chain this big earns a spin (skillChain.ts)

// One more spin waiting (and say so)
export function earnSpin(reason: string) {
    career.spins = (career.spins ?? 0) + 1;
    saveCareer();
    earn(0, 0, `REWARD SPIN · ${reason}`);
}

// ---------- THE PRIZES ----------

const money = (rarity: Rarity, chf: number): Prize => ({
    rarity, title: formatChf(chf), detail: 'CASH',
    give: () => earn(chf, 0, 'REWARD SPIN')
});
const rep = (rarity: Rarity, amount: number): Prize => ({
    rarity, title: `+${amount} REP`, detail: 'REPUTATION',
    give: () => earn(0, amount, 'REWARD SPIN')
});
const points = (rarity: Rarity, id: Attribute | 'lowest' | 'random', amount: number): Prize => {
    const pick = (): Attribute => id === 'random' ? ATTRIBUTES[Math.floor(Math.random() * ATTRIBUTES.length)].id
        : id === 'lowest' ? ATTRIBUTES.slice().sort((a, b) => attributeValue(a.id) - attributeValue(b.id))[0].id : id;
    const which = pick();
    const name = ATTRIBUTES.find(a => a.id === which)!.name;
    return { rarity, title: `+${amount} ${name}`, detail: 'SKIER RATING', give: () => addPoints(which, amount) };
};
const wax = (): Prize => {
    const race = WAXES[WAXES.length - 1];
    return { rarity: 'common', title: race.name.toUpperCase(), detail: `FREE · ${race.km} KM`, give: () => { career.wax = { id: race.id, km: race.km }; saveCareer(); } };
};
// A piece of gear you don't own, in a price band (else its price in cash)
const gearIn = (rarity: Rarity, low: number, high: number): Prize => {
    const owned = career.owned.equipment;
    const choices = ITEMS.filter(i => i.price >= low && i.price <= high && !owned.includes(i.id));
    if (!choices.length) return money(rarity, high);
    const item = choices[Math.floor(Math.random() * choices.length)];
    return {
        rarity, title: item.name.toUpperCase(), detail: `${item.maker.toUpperCase()} · WORTH ${formatChf(item.price)}`,
        give: () => { career.owned.equipment.push(item.id); saveCareer(); refreshGear(); earn(0, 0, `NEW GEAR: ${item.name.toUpperCase()} · EQUIP IT IN A SPORTS SHOP`); }
    };
};

function prize(rarity: Rarity): Prize {
    const options: (() => Prize)[] =
        rarity === 'common' ? [() => money('common', 250), () => money('common', 400), () => rep('common', 80), wax, () => points('common', 'random', 1)] :
        rarity === 'rare' ? [() => money('rare', 1000), () => rep('rare', 200), () => points('rare', 'random', 2), () => gearIn('rare', 300, 1000)] :
        rarity === 'epic' ? [() => money('epic', 3000), () => points('epic', 'lowest', 3), () => gearIn('epic', 1001, 3000), () => rep('epic', 500)] :
        [() => money('legendary', 10000), () => gearIn('legendary', 3001, 99999), () => points('legendary', 'lowest', 5)];
    return options[Math.floor(Math.random() * options.length)]();
}

function rollRarity(): Rarity {
    let r = Math.random() * WEIGHTS.reduce((s, [, w]) => s + w, 0);
    for (const [rarity, w] of WEIGHTS) { if ((r -= w) < 0) return rarity; }
    return 'common';
}

// ---------- THE SPIN ----------

let spinning = false;

export function openSpin(done: () => void) {
    if (spinning || (career.spins ?? 0) <= 0) return;
    spinning = true;
    career.spins = (career.spins ?? 0) - 1;
    saveCareer();
    refreshBadge();
    const reel: Prize[] = [];
    for (let i = 0; i < CARDS; i++) reel.push(prize(rollRarity()));
    const winner = reel[WINNER];

    const overlay = document.createElement('div');
    overlay.className = 'spin-overlay';
    overlay.innerHTML = `
        <div class="spin-title">REWARD SPIN</div>
        <div class="spin-window"><div class="spin-reel">${reel.map(card).join('')}</div><div class="spin-marker"></div></div>
        <div class="spin-result"></div>`;
    (document.querySelector('#app') ?? document.body).appendChild(overlay);
    const strip = overlay.querySelector<HTMLDivElement>('.spin-reel')!;
    const view = overlay.querySelector<HTMLDivElement>('.spin-window')!;
    // land on the winner, a little off its middle (it looks less rigged)
    const jitter = (Math.random() - 0.5) * CARD_W * 0.6;
    const stop = WINNER * (CARD_W + GAP) + CARD_W / 2 - view.clientWidth / 2 + jitter;
    strip.style.transition = 'none';
    strip.style.transform = 'translateX(0)';
    void strip.offsetWidth;
    strip.style.transition = `transform ${SPIN_SECONDS}s cubic-bezier(0.08, 0.6, 0.12, 1)`;
    strip.style.transform = `translateX(${-stop}px)`;
    window.setTimeout(() => {
        strip.children[WINNER].classList.add('won');
        playTrickChime(false);
        const result = overlay.querySelector<HTMLDivElement>('.spin-result')!;
        result.innerHTML = `<div class="spin-won ${winner.rarity}">${RARITY_NAMES[winner.rarity]}</div>
            <div class="spin-prize">${winner.title}</div><div class="spin-detail">${winner.detail}</div>
            <button class="menu-button primary" data-collect>COLLECT</button>`;
        result.querySelector('[data-collect]')!.addEventListener('click', () => {
            winner.give();
            saveCareer();
            overlay.remove();
            spinning = false;
            done();
        });
    }, SPIN_SECONDS * 1000 + 200);
}

function card(p: Prize): string {
    return `<div class="spin-card ${p.rarity}"><div class="spin-card-rarity">${RARITY_NAMES[p.rarity]}</div>
        <div class="spin-card-title">${p.title}</div><div class="spin-card-detail">${p.detail}</div></div>`;
}

// ---------- THE CAREER PAGE ----------

function spinsHtml(): string {
    const n = career.spins ?? 0;
    return `<div class="menu-section">
        <div class="menu-heading">REWARD SPINS</div>
        <div class="menu-row"><div class="menu-label">${n ? `${n} spin${n > 1 ? 's' : ''} ready` : 'No spins ready'}</div>
        <button class="menu-button ${n ? 'primary' : ''} small" data-action="spin" ${n ? '' : 'disabled'}>SPIN</button></div>
        <div class="career-help">Earn a spin for every new level, every speed trap or jump zone taken to three stars, and every skill chain over ${BIG_CHAIN.toLocaleString('en-GB')}. Prizes: cash, reputation, race wax, rating points, gear.</div>
    </div>`;
}

registerRating(spinsHtml, 'goals');
