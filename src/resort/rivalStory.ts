import { screenBusy } from '../hud';
import { career, levelOf, saveCareer, registerRivals } from '../career';
import { firstSteps } from '../firstSteps';

// --------------------------------------------------
// YOUR RIVALS
// Four racers (made up) stand in your way, one for each stage of your
// career. Each one races near the top of every race in their stage, sends
// you a message now and then (when you meet, when one of you beats the
// other) and has a GRUDGE MATCH: a 1v1 duel on their own race, for a big
// purse (3 at that race's start). Win it and that rivalry is settled; the
// next rival is waiting when you reach their level.
//
//   SILVAN PERREN   SUI  levels 1–2   the Zermatt local, cocky
//   FLORIAN HOFER   AUT  levels 3–5   the cold technician
//   EMMA LINDQVIST  SWE  levels 6–7   the speed specialist, fearless
//   PAOLO MORETTI   ITA  levels 8–10  the champion from Cervinia
// --------------------------------------------------

export interface StoryRival {
    id: string;
    name: string;               // in full, for messages
    short: string;              // as on the race boards
    nation: string;
    from: number; to: number;   // career levels of their stage
    grudge: { title: string; discipline: string };    // their race (as the slots name it)
    style: string;              // for the career page
    intro: string;
    challenge: string;          // the grudge match, offered
    beatYou: string[];          // after a race they beat you in
    youBeat: string[];          // ...and one you beat them in
    grudgeWon: string;          // you won the grudge match
    grudgeLost: string[];
}

export const STORY: StoryRival[] = [
    {
        id: 'perren', name: 'Silvan Perren', short: 'S. Perren', nation: 'SUI', from: 1, to: 2,
        grudge: { title: 'CLUB CHAMPIONSHIP', discipline: 'gs' },
        style: 'Zermatt local · giant slalom · knows every bump on the mountain',
        intro: 'So you\'re the new one everyone\'s talking about. I grew up on these pistes. Enjoy the view from behind me.',
        challenge: 'The Club Championship is mine every year. Want to take it off me? Come and try. Press 3 at the start.',
        beatYou: ['Not bad, for a tourist.', 'You turned like you were reading the piste map.', 'Maybe next season.'],
        youBeat: ['Lucky run. The snow was faster when you went.', 'Enjoy it. It won\'t happen twice.', 'My skis needed wax, that\'s all.'],
        grudgeWon: 'Fine. You\'re fast. Faster than me, today. Hofer from Austria is at the FIS races. He won\'t be as friendly as me.',
        grudgeLost: ['Club champion. Again. See you next year.', 'This mountain is mine. Come back when you know it.']
    },
    {
        id: 'hofer', name: 'Florian Hofer', short: 'F. Hofer', nation: 'AUT', from: 3, to: 5,
        grudge: { title: 'FIS RACE', discipline: 'gs' },
        style: 'Austrian · giant slalom · clean lines, no mistakes',
        intro: 'I watched your runs. Too much skidding, you lose a tenth on every gate. On the FIS circuit that is not enough.',
        challenge: 'The FIS giant slalom. You and me, same course, same time. Show me you can carve. Press 3 at the start.',
        beatYou: ['Your line was late again. Gate after gate.', 'Precision. Not courage. Remember that.', 'You skied well. I skied better.'],
        youBeat: ['Interesting. You are learning.', 'One race. We will see about the season.', 'Good line through the middle section. I will study it.'],
        grudgeWon: 'Respect. That was a clean run. Lindqvist is at the Europa Cup now. She does not brake. Ever.',
        grudgeLost: ['Again you skid in the steep part. Fix it.', 'Technique wins. Come back when yours does.']
    },
    {
        id: 'lindqvist', name: 'Emma Lindqvist', short: 'E. Lindqvist', nation: 'SWE', from: 6, to: 7,
        grudge: { title: 'EUROPA CUP', discipline: 'superg' },
        style: 'Swedish · Super-G and downhill · fearless at 120 km/h',
        intro: 'Hofer says you can turn. Cute. Up here it\'s about speed. Do you tuck, or do you think about it?',
        challenge: 'Europa Cup Super-G. Straight lines, no fear. Let\'s see who blinks first. Press 3 at the start.',
        beatYou: ['You checked your speed before the jump. I saw it.', 'Faster next time. Much faster.', 'Speed is a choice. You chose wrong.'],
        youBeat: ['Okay. That was fast. Really fast.', 'Who taught you to tuck like that?', 'Next one\'s mine.'],
        grudgeWon: 'Wow. You didn\'t blink. Moretti is waiting at the World Cup. He\'s never lost a downhill at home.',
        grudgeLost: ['You blinked.', 'Too careful. Let them run!']
    },
    {
        id: 'moretti', name: 'Paolo Moretti', short: 'P. Moretti', nation: 'ITA', from: 8, to: 99,
        grudge: { title: 'WORLD CUP', discipline: 'downhill' },
        style: 'Italian · downhill · the champion from Cervinia, just over the border',
        intro: 'Benvenuto. I\'ve won here more times than I can count. The Matterhorn has two sides. Both of them are mine.',
        challenge: 'The World Cup downhill. The biggest race on the mountain. Beat me there and they\'ll write your name on it. Press 3 at the start.',
        beatYou: ['Experience. You can\'t buy it in the shops.', 'Bravo. But not enough.', 'The mountain still knows my name better.'],
        youBeat: ['Hm. That has not happened for a long time.', 'You are the real thing.', 'Enjoy it. I will be back.'],
        grudgeWon: 'Complimenti. The mountain is yours now. Legend of Zermatt. I mean it.',
        grudgeLost: ['Not today, ragazzo.', 'One day, maybe. Not today.']
    }
];

// What the story keeps in the career save
interface StorySave { met: string[]; settled: string[] }

function save(): StorySave {
    const c = career as typeof career & { story?: StorySave };
    if (!c.story) c.story = { met: [], settled: [] };
    return c.story;
}

// The rival of your stage, at a career level
export function rivalOfLevel(level: number): StoryRival | null {
    return STORY.find(r => level >= r.from && level <= r.to) ?? null;
}

export function storyRival(short: string): StoryRival | null {
    return STORY.find(r => r.short === short) ?? null;
}

export function settled(r: StoryRival): boolean {
    return save().settled.includes(r.id);
}

export function met(r: StoryRival): boolean {
    return save().met.includes(r.id);
}

// A race's field: the rival of its stage is in it, second fastest (the
// winner's place is for you to take, theirs too)
// (and the rivals of other stages aren't: `pool` gives other names)
export function placeStoryRival(field: { name: string; nation: string; time: number }[], level: number, pool: [string, string][]) {
    const r = rivalOfLevel(level);
    for (const f of field) {
        const other = STORY.find(o => o.short === f.name && o !== r);
        if (!other) continue;
        const free = pool.find(([name]) => !STORY.some(o => o.short === name) && !field.some(g => g.name === name));
        if (free) [f.name, f.nation] = free;
    }
    if (!r || field.length < 3) return;
    const at = field.findIndex(f => f.name === r.short);
    if (at >= 0) {
        // (swap places, the times stay in order)
        const other = field[1];
        [field[1].name, field[1].nation, field[at].name, field[at].nation] = [r.short, r.nation, other.name, other.nation];
    } else {
        field[1].name = r.short;
        field[1].nation = r.nation;
    }
}

// ---------- THE MESSAGES ----------

let card: HTMLDivElement | null = null;
const queue: { rival: StoryRival; text: string; kind: string }[] = [];
let showing = 0;            // seconds the card has been up
const QUIET = 4;            // seconds with nothing else to read before the next card
let quiet = 0;

function cardElement(): HTMLDivElement {
    if (card) return card;
    card = document.createElement('div');
    card.className = 'rival-card';
    card.addEventListener('click', () => { showing = 99; });
    (document.querySelector('.top-centre') ?? document.querySelector('#hud')!).appendChild(card);
    return card;
}

export function say(rival: StoryRival, text: string, kind = 'MESSAGE') {
    queue.push({ rival, text, kind });
}

function pick(lines: string[]): string {
    return lines[Math.floor(Math.random() * lines.length)];
}

// Every frame: introduce the rival of your stage, show the messages one
// by one (not while you race)
export function updateStory(dt: number, racing: boolean) {
    const story = save();
    const level = levelOf(career.reputation).level;
    const r = rivalOfLevel(level);
    // (not in your first minutes on skis: firstSteps.ts)
    if (r && !story.met.includes(r.id) && !racing && firstSteps() >= 1) {
        story.met.push(r.id);
        saveCareer();
        say(r, r.intro, 'NEW RIVAL');
        say(r, r.challenge, 'GRUDGE MATCH');
    }
    const el = cardElement();
    if (showing > 0) {
        showing += dt;
        const words = el.textContent?.split(' ').length ?? 20;
        if (showing > Math.max(7, words / 3.2) || racing) {
            showing = 0;
            el.classList.remove('open');
        }
        return;
    }
    // (never on top of something else to read, and not two in a row: it
    // waits its turn, a few quiet seconds)
    quiet = racing || !queue.length || screenBusy() ? 0 : quiet + dt;
    if (quiet < QUIET) return;
    quiet = 0;
    const m = queue.shift()!;
    el.innerHTML = `<div class="rival-card-kind">${m.kind}</div><div class="rival-card-name">${m.rival.name.toUpperCase()} · ${m.rival.nation}</div><div class="rival-card-text">“${m.text}”</div>`;
    el.classList.add('open');
    showing = 0.001;
}

// After a race: a word from your stage's rival, if they were in it
export function afterRace(board: { name: string; you: boolean }[]) {
    const mine = board.findIndex(b => b.you);
    for (const r of STORY) {
        if (!met(r)) continue;
        const theirs = board.findIndex(b => b.name === r.short);
        if (theirs < 0) continue;
        // (not after every race: now and then)
        if (Math.random() > 0.6) continue;
        say(r, pick(mine < theirs ? r.youBeat : r.beatYou), mine < theirs ? 'YOU BEAT THEM' : 'THEY BEAT YOU');
    }
}

// The grudge match is over
export function afterGrudge(r: StoryRival, won: boolean): boolean {
    const story = save();
    const first = won && !story.settled.includes(r.id);
    if (first) {
        story.settled.push(r.id);
        saveCareer();
    }
    say(r, won ? r.grudgeWon : pick(r.grudgeLost), won ? 'GRUDGE MATCH WON' : 'GRUDGE MATCH LOST');
    return first;
}

// ---------- THE CAREER PAGE ----------

registerRivals(() => {
    const level = levelOf(career.reputation).level;
    const rows = STORY.map(r => {
        const known = met(r);
        const duel = career.duels?.[r.short];
        const record = duel ? `${duel.won}–${duel.lost}` : '0–0';
        const status = settled(r) ? 'RIVALRY SETTLED ✓' : known ? `GRUDGE MATCH: ${r.grudge.title} ${r.grudge.discipline === 'gs' ? 'GIANT SLALOM' : r.grudge.discipline === 'superg' ? 'SUPER-G' : r.grudge.discipline.toUpperCase()} · PRESS 3 AT ITS START` : `YOU'LL MEET AT LEVEL ${r.from}`;
        return `
            <div class="rival-row${known ? '' : ' unknown'}">
                <div class="rival-row-name">${known || level >= r.from ? r.name.toUpperCase() : '???'} <span>${r.nation} · LEVELS ${r.from}–${r.to}</span></div>
                <div class="rival-row-style">${known ? r.style : 'Someone is waiting further up the ladder.'}</div>
                <div class="rival-row-status">HEAD TO HEAD ${record} · ${status}</div>
            </div>`;
    }).join('');
    return `
        <div class="menu-section">
            <div class="menu-heading">RIVALS</div>
            <div class="career-help">One rival stands in your way at each stage of your career. Beat them in their grudge match to settle it.</div>
            ${rows}
        </div>`;
});

// ---------- FOR THE CAREER HUB ----------

// The rival of your stage, and where you stand with them
export function rivalSummary(): { rival: StoryRival; met: boolean; settled: boolean; won: number; lost: number } | null {
    const r = rivalOfLevel(levelOf(career.reputation).level);
    if (!r) return null;
    const duel = career.duels?.[r.short];
    return { rival: r, met: met(r), settled: settled(r), won: duel?.won ?? 0, lost: duel?.lost ?? 0 };
}
