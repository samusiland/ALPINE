import { career, formatChf, spend } from './career';

// --------------------------------------------------
// LIFT PASS
// Your pass covers all of Zermatt's lifts, including the ones up on the
// glacier at Plateau Rosa and Testa Grigia (Zermatt runs those). The
// lifts on the Italian side, in Breuil-Cervinia and Valtournenche, need
// the INTERNATIONAL extension, as in the real Matterhorn Ski Paradise.
// You buy it for the day at the first Italian lift you want to ride:
// it's valid until midnight.
// --------------------------------------------------

export const INTERNATIONAL_PRICE = 25;          // CHF for the day

// Today's date on your computer (a day pass runs out at midnight)
function today(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function hasInternational(): boolean {
    return career.internationalPass === today();
}

// Buy today's extension: '' if bought, otherwise why not
export function buyInternational(): string {
    if (hasInternational()) return '';
    if (!spend(INTERNATIONAL_PRICE)) return `THE INTERNATIONAL PASS COSTS ${formatChf(INTERNATIONAL_PRICE)}: YOU HAVE ${formatChf(career.chf)}`;
    career.internationalPass = today();
    return '';
}

// For the career page
export function passHtml(): string {
    const row = (label: string, value: string) => `<div class="menu-row"><div class="menu-label">${label}</div><div class="career-value">${value}</div></div>`;
    return `
        <div class="menu-section">
            <div class="menu-heading">LIFT PASS</div>
            ${row('Zermatt', 'Season pass')}
            ${row('Breuil-Cervinia · Valtournenche', hasInternational() ? 'International: valid today' : `Not today (${formatChf(INTERNATIONAL_PRICE)} at an Italian lift)`)}
        </div>`;
}
