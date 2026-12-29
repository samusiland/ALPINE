import { workOutLand, workOutWideLand, type LandJob, type LandResult, type LightMap, type WideJob } from './landMath.ts';

// Has the heavy sums about the land (landMath.ts) done by helpers on other
// processor cores (landWorker.ts). If the browser won't start one, or it
// fails, they're done here instead: slower, the same result.
function ask<Job, Result>(job: Job, doItHere: (job: Job) => Result): Promise<Result> {
    return new Promise((resolve, reject) => {
        let settled = false;
        const here = () => {
            if (settled) return;
            settled = true;
            try { resolve(doItHere(job)); } catch (error) { reject(error); }
        };
        try {
            const helper = new Worker(new URL('./landWorker.ts', import.meta.url), { type: 'module' });
            helper.onmessage = (event: MessageEvent<Result>) => {
                helper.terminate();
                if (!settled) { settled = true; resolve(event.data); }
            };
            helper.onerror = () => { helper.terminate(); here(); };
            helper.postMessage(job);        // (copied, not given away: the game keeps using the heights)
        } catch {
            here();
        }
    });
}

export const askAboutLand = (job: LandJob): Promise<LandResult> => ask(job, workOutLand);
export const askAboutWideLand = (job: WideJob): Promise<LightMap> => ask(job, workOutWideLand);
