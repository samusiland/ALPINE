import { career, formatChf, levelOf } from './career';

// --------------------------------------------------
// JOBS
// Work on the mountain for money and reputation (press J for the job
// board, anywhere). The resort hands out the jobs (see
// resort/resortJobs.ts):
//
//   SKI SCHOOL     lead a class of kids down an easy piste. They follow
//                  your tracks at their own (slow) speed: ski too fast
//                  and you lose them, knock one over and the parents
//                  complain. You're paid by the stars you keep.
//   SKI PATROL     four kinds of work:
//                  RESCUE: take the akja from the rescue point at the
//                  top (ENTER), ski it down to the injured skier
//                  (crossed skis), load them in (ENTER) and take them
//                  down gently; paid by how smooth the ride was.
//                  AVALANCHE: a skier buried off the piste; search with
//                  the patrol's transceiver, probe and shovel.
//                  CLOSE A PISTE: rope and sign at the top, sweep it
//                  down, close the bottom; closed until the morning.
//                  MORNING CHECK: pass every checkpoint top to bottom.
//   COURIER        take a delivery from the village up to a mountain
//                  restaurant. Quick delivery pays a bonus.
//
// One job at a time. New offers come every few minutes.
// --------------------------------------------------

export interface JobOffer {
    id: string;
    title: string;                  // e.g. 'SKI SCHOOL · Standard 7'
    description: string;
    metres: number;                 // from you to where it starts
    pay: number;                    // CHF (the most it can pay)
    reputation: number;
    level: number;                  // career level needed
}

interface JobService {
    offers(): JobOffer[];
    current(): { title: string; objective: string } | null;
    take(id: string): string;       // '' when taken, otherwise why not
    quit(): void;
}

let service: JobService | null = null;

export function registerJobs(s: JobService) {
    service = s;
}

export function takeJob(id: string): string {
    return service ? service.take(id) : 'There are no jobs here.';
}

export function quitJob() {
    service?.quit();
}

function escape(text: string): string {
    return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
}

function away(metres: number): string {
    return metres < 1000 ? `${Math.round(metres / 10) * 10} m away` : `${(metres / 1000).toFixed(1)} km away`;
}

// The job board (a page of the menu)
export function jobsPageHtml(message = ''): string {
    const level = levelOf(career.reputation).level;
    const now = service?.current() ?? null;
    const offers = service?.offers() ?? [];
    const current = now ? `
        <div class="menu-section">
            <div class="menu-heading">YOUR JOB</div>
            <div class="shop-item worn">
                <div class="shop-item-text">
                    <div class="shop-item-name">${escape(now.title)}</div>
                    <div class="shop-item-description">${escape(now.objective)}</div>
                </div>
                <button class="shop-button" data-action="job-quit">GIVE UP</button>
            </div>
        </div>` : '';
    // (a line each; what you do there is behind a click. Jobs above your
    // level aren't listed, only how many there are)
    const mine = offers.filter(o => level >= o.level), later = offers.filter(o => level < o.level);
    const rows = mine.map(offer => {
        const button = now
            ? `<span class="shop-locked">${formatChf(offer.pay)}</span>`
            : `<button class="shop-button buy" data-action="job-take" data-job="${escape(offer.id)}">${formatChf(offer.pay)}</button>`;
        return `
            <div class="shop-item">
                <details class="shop-item-text">
                    <summary><span class="shop-item-name">${escape(offer.title)}</span><span class="shop-more">${away(offer.metres)} · +${offer.reputation} rep</span></summary>
                    <div class="shop-item-description">${escape(offer.description)}</div>
                </details>
                ${button}
            </div>`;
    }).join('');
    const more = later.length ? `<div class="shop-item-description">${later.length} more ${later.length > 1 ? 'jobs open' : 'job opens'} at level ${Math.min(...later.map(o => o.level))}.</div>` : '';
    return `
        <div class="shop-header">
            <div class="shop-name">Job board</div>
            <div class="shop-money">${formatChf(career.chf)}</div>
        </div>
        ${message ? `<div class="shop-message">${escape(message)}</div>` : ''}
        ${current}
        <div class="menu-section">
            <div class="menu-heading">${now ? 'MORE WORK (FINISH OR GIVE UP YOUR JOB FIRST)' : 'WORK AVAILABLE'}</div>
            ${rows || '<div class="shop-item-description">No work right now. Come back in a few minutes.</div>'}
            ${more}
        </div>
        <div class="shop-item-description">Jobs done: ${career.stats.jobs}. New offers every few minutes.</div>`;
}
