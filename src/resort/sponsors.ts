import { career, earn, formatChf, levelOf, registerSponsors, saveCareer } from '../career';
import { ITEMS, equipItem } from '../equipment';
import { player } from '../player';

// --------------------------------------------------
// SPONSORS
// Sponsors (all invented) offer you contracts: a signing fee now, money
// for each goal you reach, a bonus when you've reached them all, and the
// gear makers give you their next gear (even if it's above your level).
// Goals are for this season: when it ends, an unfinished contract runs
// out. Three offers at a time, fitting your level; up to two signed.
//
//   WEISSHORN, HÖRNLI RACING   skis
//   MONTE ROSA                 boots
//   GORNER                     suits
//   RIFFEL                     poles
//   GLETSCHER ENERGY           an energy drink: tricks and speed
//   VALAIS WATCH CO.           watches: wins and the season standings
// --------------------------------------------------

type Kind = 'podiums' | 'wins' | 'duels' | 'speed' | 'tricks' | 'km' | 'season';

interface Goal {
    kind: Kind;
    target: number;
    discipline?: string;        // only races of this discipline count
    progress: number;
    done: boolean;
}

interface Contract {
    id: string;
    sponsor: string;
    signing: number;            // CHF when you sign
    perGoal: number;            // CHF for each goal reached
    bonus: number;              // CHF for all of them
    reputation: number;         // REP with the bonus
    gear: string;               // item id ('' = none)
    goals: Goal[];
    season: number;             // the season it's for
    base: { tricks: number; metres: number };      // your stats when you signed
}

interface SponsorSave { offers: Contract[]; active: Contract[]; done: string[]; nextId: number; offersFor: number }

interface Sponsor { name: string; line: string; kinds: Kind[]; gear?: string[]; disciplines?: string[] }

const SPONSORS: Sponsor[] = [
    { name: 'Weisshorn', line: 'Skis for every snow', kinds: ['podiums', 'km'], gear: ['skis-allround', 'skis-carve', 'skis-carve', 'skis-gs'] },
    { name: 'Hörnli Racing', line: 'Race skis', kinds: ['wins', 'podiums'], gear: ['skis-carve', 'skis-gs', 'skis-speed', 'skis-speed'], disciplines: ['gs', 'downhill', 'superg'] },
    { name: 'Monte Rosa', line: 'Ski boots', kinds: ['podiums', 'duels'], gear: ['boots-sport', 'boots-race', 'boots-plug', 'boots-plug'] },
    { name: 'Gorner', line: 'Race suits', kinds: ['speed', 'podiums'], gear: ['suit-softshell', 'suit-gs', 'suit-speed', 'suit-speed'], disciplines: ['downhill', 'superg'] },
    { name: 'Riffel', line: 'Poles', kinds: ['duels', 'wins'], gear: ['poles-alu', 'poles-carbon', 'poles-speed', 'poles-speed'], disciplines: ['slalom', 'gs'] },
    { name: 'Gletscher Energy', line: 'Energy drink', kinds: ['tricks', 'speed'] },
    { name: 'Valais Watch Co.', line: 'Swiss watches', kinds: ['wins', 'season'] }
];

// By tier (your circuit: club, Swiss Cup, Europa Cup, World Cup)
const TARGET: Record<Kind, number[]> = {
    podiums: [2, 3, 3, 4], wins: [1, 2, 2, 3], duels: [2, 3, 4, 5], speed: [70, 90, 110, 125],
    tricks: [10, 20, 30, 40], km: [15, 25, 40, 60], season: [3, 3, 3, 2]
};
const SIGNING = [150, 450, 1200, 3000];
const DISCIPLINE: Record<string, string> = { slalom: 'slalom', gs: 'giant slalom', superg: 'Super-G', downhill: 'downhill' };
const MAX_ACTIVE = 2;
const OFFERS = 3;

function tier(): number {
    const level = levelOf(career.reputation).level;
    return level <= 2 ? 0 : level <= 5 ? 1 : level <= 7 ? 2 : 3;
}

function seasonNumber(): number {
    return (career as typeof career & { season?: { number: number } }).season?.number ?? 1;
}

function save(): SponsorSave {
    const c = career as typeof career & { sponsors?: SponsorSave };
    if (!c.sponsors) c.sponsors = { offers: [], active: [], done: [], nextId: 1, offersFor: 0 };
    return c.sponsors;
}

function random<T>(list: T[]): T {
    return list[Math.floor(Math.random() * list.length)];
}

// A contract offer from one sponsor, fitting your level
function makeOffer(s: SponsorSave, sponsor: Sponsor): Contract {
    const t = tier();
    const goals: Goal[] = sponsor.kinds.map(kind => {
        const goal: Goal = { kind, target: TARGET[kind][t], progress: 0, done: false };
        // (some ask for a discipline: fewer of them)
        // (only a discipline your season races: race ids start with it)
        const raced = new Set(((career as typeof career & { season?: { events: string[] } }).season?.events ?? []).map(id => id.split('-')[0]));
        const possible = (sponsor.disciplines ?? []).filter(d => raced.has(d));
        if (possible.length && (kind === 'podiums' || kind === 'wins') && Math.random() < 0.6) {
            goal.discipline = random(possible);
            goal.target = Math.max(1, Math.round(goal.target * 0.6));
        }
        return goal;
    });
    // (the gear makers give their gear; the others pay more instead)
    let gear = sponsor.gear ? sponsor.gear[t] : '';
    if (gear && career.owned.equipment.includes(gear)) gear = '';
    const money = gear ? 1 : 1.6;
    const signing = Math.round(SIGNING[t] * money / 10) * 10;
    return {
        id: `c${s.nextId++}`, sponsor: sponsor.name, signing, perGoal: Math.round(signing * 0.8 / 10) * 10, bonus: signing * 2,
        reputation: [80, 220, 500, 1100][t], gear, goals, season: seasonNumber(), base: { tricks: 0, metres: 0 }
    };
}

// Fresh offers (a new season, a contract signed or ended, or none yet)
function refillOffers(s: SponsorSave) {
    const busy = new Set([...s.active.map(c => c.sponsor), ...s.offers.map(c => c.sponsor)]);
    const free = SPONSORS.filter(sp => !busy.has(sp.name));
    while (s.offers.length < OFFERS && free.length) {
        const sponsor = free.splice(Math.floor(Math.random() * free.length), 1)[0];
        s.offers.push(makeOffer(s, sponsor));
    }
    s.offersFor = seasonNumber();
}

export function signContract(id: string): string {
    const s = save();
    const offer = s.offers.find(o => o.id === id);
    if (!offer) return 'That offer is gone.';
    if (s.active.length >= MAX_ACTIVE) return `You can have ${MAX_ACTIVE} sponsors at a time: finish a contract first.`;
    s.offers.splice(s.offers.indexOf(offer), 1);
    offer.season = seasonNumber();
    offer.base = { tricks: career.stats.tricks, metres: career.stats.metres };
    s.active.push(offer);
    refillOffers(s);
    earn(offer.signing, 0, `SIGNED WITH ${offer.sponsor.toUpperCase()}`);
    saveCareer();
    return '';
}

// ---------- PROGRESS ----------

function goalText(g: Goal): string {
    const d = g.discipline ? ` ${DISCIPLINE[g.discipline]}` : '';
    const n = g.target;
    switch (g.kind) {
        case 'podiums': return `${n} podium${n > 1 ? 's' : ''} (top 3)${d ? ` in${d}` : ''}`;
        case 'wins': return `win ${n} race${n > 1 ? 's' : ''}${d ? ` in${d}` : ''}`;
        case 'duels': return `win ${n} 1v1 duel${n > 1 ? 's' : ''}`;
        case 'speed': return `reach ${n} km/h`;
        case 'tricks': return `land ${n} tricks`;
        case 'km': return `ski ${n} km`;
        case 'season': return `finish the season in the top ${n}`;
    }
}

function reach(c: Contract, g: Goal, value: number) {
    if (g.done) return;
    g.progress = Math.min(g.target, Math.max(g.progress, value));
    if (g.progress < g.target) return;
    g.done = true;
    earn(c.perGoal, 0, `${c.sponsor.toUpperCase()}: GOAL REACHED`);
    if (c.goals.every(x => x.done)) complete(c);
    saveCareer();
}

function complete(c: Contract) {
    const s = save();
    s.active.splice(s.active.indexOf(c), 1);
    s.done.push(`${c.sponsor} (season ${c.season})`);
    earn(c.bonus, c.reputation, `${c.sponsor.toUpperCase()} CONTRACT COMPLETE`);
    if (c.gear) {
        const item = ITEMS.find(i => i.id === c.gear);
        if (item && !career.owned.equipment.includes(item.id)) {
            career.owned.equipment.push(item.id);
            equipItem(item.id);
            earn(0, 0, `NEW GEAR FROM ${c.sponsor.toUpperCase()}: ${item.name.toUpperCase()} (YOU'RE WEARING IT)`);
        }
    }
    refillOffers(s);
}

// A race finished (any kind): your place, its discipline, and a duel won
export function sponsorRace(place: number, discipline: string, duelWon: boolean) {
    for (const c of save().active.slice()) {
        for (const g of c.goals) {
            if (g.discipline && g.discipline !== discipline) continue;
            if (g.kind === 'podiums' && place <= 3) reach(c, g, g.progress + 1);
            if (g.kind === 'wins' && place === 1) reach(c, g, g.progress + 1);
            if (g.kind === 'duels' && duelWon) reach(c, g, g.progress + 1);
        }
    }
}

// The season is over: your place overall (contracts for it end now)
export function sponsorSeasonEnded(rank: number) {
    const s = save();
    for (const c of s.active.slice()) {
        for (const g of c.goals) if (g.kind === 'season' && rank <= g.target) reach(c, g, g.target);
    }
}

// Every frame: speed, tricks and kilometres; contracts of a past season run out
export function updateSponsors() {
    const s = save();
    const season = seasonNumber();
    for (const c of s.active.slice()) {
        if (c.season < season) {
            s.active.splice(s.active.indexOf(c), 1);
            earn(0, 0, `${c.sponsor.toUpperCase()} CONTRACT RAN OUT`);
            continue;
        }
        for (const g of c.goals) {
            if (g.done) continue;
            if (g.kind === 'speed' && !player.riding && !player.inTaxi && !player.inHeli && !player.gliding && !player.wingsuit) reach(c, g, Math.floor(player.speed * 3.6));
            if (g.kind === 'tricks') reach(c, g, career.stats.tricks - c.base.tricks);
            if (g.kind === 'km') reach(c, g, Math.floor((career.stats.metres - c.base.metres) / 1000));
        }
    }
    if (s.offersFor !== season) {
        // (a new season: new offers)
        s.offers = [];
        refillOffers(s);
        saveCareer();
    } else if (s.offers.length < OFFERS) {
        refillOffers(s);
    }
}

// ---------- THE CAREER PAGE ----------

function contractHtml(c: Contract, signed: boolean): string {
    const item = c.gear ? ITEMS.find(i => i.id === c.gear) : null;
    const goals = c.goals.map(g => {
        const bar = signed ? `<span class="sponsor-bar"><span style="width:${Math.round(g.progress / g.target * 100)}%"></span></span><span class="sponsor-count">${g.kind === 'season' ? (g.done ? '✓' : '') : `${g.progress}/${g.target}`}</span>` : '';
        return `<div class="sponsor-goal${g.done ? ' done' : ''}"><span>${g.done ? '✓ ' : ''}${goalText(g)}</span>${bar}</div>`;
    }).join('');
    const pay = `${signed ? '' : `${formatChf(c.signing)} to sign · `}${formatChf(c.perGoal)} a goal · ${formatChf(c.bonus)} + ${c.reputation} REP for all${item ? ` · and their ${item.name}` : ''}`;
    const line = SPONSORS.find(s => s.name === c.sponsor)?.line ?? '';
    return `
        <div class="sponsor${signed ? ' signed' : ''}">
            <div class="sponsor-head"><span class="sponsor-name">${c.sponsor.toUpperCase()}</span><span class="sponsor-line">${line}</span>
            ${signed ? '' : `<button class="race-go" data-action="sponsor-sign" data-offer="${c.id}">SIGN</button>`}</div>
            ${goals}
            <div class="sponsor-pay">${pay}</div>
        </div>`;
}

registerSponsors({
    html: () => {
        const s = save();
        if (s.offersFor !== seasonNumber() || s.offers.length < OFFERS) refillOffers(s);
        const active = s.active.map(c => contractHtml(c, true)).join('');
        const offers = s.offers.map(c => contractHtml(c, false)).join('');
        return `
            <div class="menu-section">
                <div class="menu-heading">SPONSORS · ${s.active.length} OF ${MAX_ACTIVE} SIGNED</div>
                <div class="career-help">Sign a sponsor's contract for a fee now, money for each goal, a bonus for all of them, and from the gear makers their next gear. The goals are for this season: when it ends, an unfinished contract runs out.${s.done.length ? ` Contracts completed: ${s.done.length}.` : ''}</div>
                ${active || ''}
                ${s.active.length < MAX_ACTIVE ? `<div class="menu-heading sponsor-offers">OFFERS</div>${offers}` : ''}
            </div>`;
    },
    sign: signContract
});

// ---------- FOR THE CAREER HUB ----------

export function sponsorSummary(): { active: { sponsor: string; done: number; goals: string[] }[]; offers: number; free: number } {
    const s = save();
    return {
        active: s.active.map(c => ({ sponsor: c.sponsor, done: c.goals.filter(g => g.done).length, goals: c.goals.map(g => `${g.done ? '✓ ' : ''}${goalText(g)}${g.done || g.kind === 'season' ? '' : ` (${g.progress}/${g.target})`}`) })),
        offers: s.offers.length,
        free: MAX_ACTIVE - s.active.length
    };
}
