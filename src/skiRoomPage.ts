import { career, formatChf, levelOf } from './career';
import { allSkis, effectLabels, equippedItem, owns, skiSwapProblem, type Item } from './equipment';
import { designOf, PATTERNS, SKI_COLOURS, TEXTS } from './skiDesign';

// --------------------------------------------------
// THE MY SKIS PAGE (the menu, over the ski room: skiRoom.ts)
// The pair you're looking at, with what it's good at and the buttons to
// ski on it or design it; its design (when DESIGN is open); and every
// pair in the rack, the ones you don't have yet with what they cost or
// what you must do to get them.
// --------------------------------------------------

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

// A small picture of the pair's design, for the list
function chip(item: Item): string {
    const d = designOf(item.id);
    const pattern = d.pattern === 'fade' ? `linear-gradient(90deg, ${d.base}, ${d.accent})`
        : d.pattern === 'stripe' ? `linear-gradient(0deg, ${d.base} 38%, ${d.accent} 38%, ${d.accent} 62%, ${d.base} 62%)`
        : d.pattern === 'split' ? `linear-gradient(100deg, ${d.base} 50%, ${d.accent} 50%)`
        : d.pattern === 'tip' ? `linear-gradient(90deg, ${d.accent} 12%, ${d.base} 12%, ${d.base} 78%, ${d.accent} 78%)`
        : `linear-gradient(90deg, ${d.base} 70%, ${d.accent} 70%)`;
    return `<span class="skis-chip" style="background:${pattern}"></span>`;
}

function state(item: Item): string {
    if (equippedItem('skis').id === item.id) return '<span class="skis-state on">ON YOUR FEET</span>';
    if (owns(item.id)) return '<span class="skis-state">IN THE RACK</span>';
    if (item.unlock) return `<span class="skis-state locked">${item.unlock.short}</span>`;
    const level = levelOf(career.reputation).level;
    return `<span class="skis-state locked">${level < item.level ? `LEVEL ${item.level} · ` : ''}${formatChf(item.price)} AT A SKI SHOP</span>`;
}

export function skisPageHtml(selectedId: string, designing: boolean, message: string): string {
    const skis = allSkis();
    const item = skis.find(i => i.id === selectedId) ?? equippedItem('skis');
    const have = owns(item.id);
    const on = equippedItem('skis').id === item.id;
    const spec = item.ski!;
    const effects = effectLabels(item.effects).map(l => `<span>${l}</span>`).join('') || '<span class="plain">STANDARD</span>';
    const problem = !on && have ? skiSwapProblem() : null;
    const buttons = on
        ? '<span class="shop-worn">ON YOUR FEET</span>'
        : have
            ? (problem ? `<span class="shop-locked">${escape(problem)}</span>` : '<button class="shop-button buy" data-action="ski-equip">SKI ON THESE</button>')
            : '';
    const designButton = have ? `<button class="shop-button" data-action="ski-design">${designing ? 'DONE' : 'DESIGN'}</button>` : '';
    const card = `
        <div class="skis-card">
            <div class="skis-card-name">${escape(item.name)} <small>${escape(item.maker)}</small></div>
            <div class="skis-card-kind">${escape(spec.kind.toUpperCase())} · ${Math.round(spec.length * 100)} CM · ${spec.waist} MM UNDER THE BOOT</div>
            <div class="shop-item-description">${escape(item.description)}</div>
            <div class="shop-effects">${effects}</div>
            ${have ? '' : `<div class="career-help">${item.unlock ? `Not for sale: ${escape(item.unlock.short.toLowerCase())} and they're yours.` : 'Buy them at one of the village\'s sports shops and they go in your rack.'}</div>`}
            <div class="skis-buttons">${buttons}${designButton}</div>
            ${message ? `<div class="shop-message">${escape(message)}</div>` : ''}
        </div>`;

    let design = '';
    if (designing && have) {
        const d = designOf(item.id);
        const swatches = (part: 'base' | 'accent') => SKI_COLOURS.map(c =>
            `<button class="swatch ski-swatch${d[part] === c ? ' selected' : ''}" data-action="ski-colour" data-part="${part}" data-color="${c}" style="background:${c}" title="${c}"></button>`).join('');
        const patterns = PATTERNS.map(p =>
            `<button class="${d.pattern === p.id ? 'selected' : ''}" data-action="ski-pattern" data-value="${p.id}">${p.label}</button>`).join('');
        const texts = TEXTS.map(t =>
            `<button class="${d.text === t.id ? 'selected' : ''}" data-action="ski-text" data-value="${t.id}">${t.label}</button>`).join('');
        design = `
            <div class="menu-section skis-design">
                <div class="menu-heading">DESIGN · ${escape(item.name.toUpperCase())}</div>
                <div class="skis-design-label">COLOUR</div>
                <div class="swatches ski-swatches">${swatches('base')}</div>
                <div class="skis-design-label">PATTERN</div>
                <div class="segmented skis-choices">${patterns}</div>
                <div class="skis-design-label">PATTERN COLOUR</div>
                <div class="swatches ski-swatches">${swatches('accent')}</div>
                <div class="skis-design-label">WRITING</div>
                <div class="segmented skis-choices">${texts}</div>
                <button class="menu-button skis-reset" data-action="ski-reset">BACK TO THE FACTORY DESIGN</button>
            </div>`;
    }

    const rows = skis.map(i => `
        <button class="skis-row${i.id === item.id ? ' selected' : ''}${owns(i.id) ? '' : ' missing'}" data-action="ski-pick" data-item="${i.id}">
            ${chip(i)}
            <span class="skis-row-text"><span class="skis-row-name">${escape(i.name)}</span><span class="skis-row-kind">${escape(i.ski!.kind)}</span></span>
            ${state(i)}
        </button>`).join('');
    const count = skis.filter(i => owns(i.id)).length;
    return `
        ${card}
        ${design}
        <div class="menu-section">
            <div class="menu-heading">YOUR RACK · ${count} OF ${skis.length} PAIRS</div>
            ${rows}
        </div>`;
}
