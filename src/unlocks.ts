import { career, levelOf } from './career';

// --------------------------------------------------
// WHAT OPENS AT WHICH LEVEL
// Skiing, the lifts, the map, races, jobs and the shops are there from
// the start. The big extras open one after another as your career level
// goes up, so there's always one new thing to try, not all at once.
//
// To move one to another level, change its number here: everything else
// (its key, its hints, the lists in the menu) follows.
//
// Somebody who had already done one of them before levels opened things
// keeps it (career.opened).
// --------------------------------------------------

export type Feature = 'sled' | 'touring' | 'fishing' | 'wing' | 'skijump' | 'helicopter' | 'wingsuit' | 'climb';

export interface FeatureInfo {
    level: number;
    name: string;
    how: string;                    // where or how to start it
}

export const FEATURES: Record<Feature, FeatureInfo> = {
    sled: { level: 2, name: 'Sledding', how: 'Take a sled from the rack at the top of a sled run' },
    touring: { level: 2, name: 'Ski touring', how: 'Stop and press K: walk uphill on your skis' },
    fishing: { level: 3, name: 'Ice fishing', how: 'Stop on a frozen lake and press E' },
    wing: { level: 3, name: 'Speed-flying wing', how: 'Jump, then press G' },
    skijump: { level: 4, name: 'Ski jump', how: 'Stop at the bottom of the ski jump and press ENTER' },
    helicopter: { level: 5, name: 'Your helicopter', how: 'Press H to call it' },
    wingsuit: { level: 6, name: 'Wingsuit', how: 'High in the air, press V' },
    climb: { level: 7, name: 'Climbing the Matterhorn', how: 'Meet your guide at Schwarzsee' }
};
const ALL = Object.keys(FEATURES) as Feature[];

export function isOpen(feature: Feature): boolean {
    if (levelOf(career.reputation).level >= FEATURES[feature].level) return true;
    // (the helipad on the penthouse's roof comes with the helicopter)
    if (feature === 'helicopter' && career.owned.properties.some(id => id.startsWith('home-7-'))) return true;
    return !!career.opened?.includes(feature);
}

// 'SKI TOURING · OPENS AT LEVEL 2'
export function lockedText(feature: Feature): string {
    return `${FEATURES[feature].name.toUpperCase()} · OPENS AT LEVEL ${FEATURES[feature].level}`;
}

// The ones that open on reaching a level (not those you had already)
export function openingAt(level: number): FeatureInfo[] {
    return ALL.filter(f => FEATURES[f].level === level && !career.opened?.includes(f)).map(f => FEATURES[f]);
}

// The next level that opens something, and what (null: all open)
export function nextOpening(): { level: number; names: string } | null {
    const closed = ALL.filter(f => !isOpen(f));
    if (!closed.length) return null;
    const level = Math.min(...closed.map(f => FEATURES[f].level));
    return { level, names: closed.filter(f => FEATURES[f].level === level).map(f => FEATURES[f].name).join(' and ') };
}

// On the career page
export function unlocksHtml(): string {
    const count = ALL.filter(isOpen).length;
    const rows = ALL.map(f => {
        const { name, how, level } = FEATURES[f], open = isOpen(f);
        return `<div class="unlock-row${open ? ' open' : ''}"><div><div class="unlock-name">${name}</div><div class="unlock-how">${how}</div></div><span>${open ? 'OPEN' : `LEVEL ${level}`}</span></div>`;
    }).join('');
    return `<div class="menu-section"><div class="menu-heading">NEW THINGS TO DO <span class="daily-left">${count} OF ${ALL.length} OPEN</span></div>${rows}</div>`;
}
