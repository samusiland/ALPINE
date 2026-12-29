import { workOutLand, workOutWideLand, type LandJob, type WideJob } from './landMath.ts';

// A helper that does heavy sums about the land on another processor core
// while the world loads (landMath.ts, asked by landHelper.ts)
const helper = self as unknown as { onmessage: (event: MessageEvent<LandJob | WideJob>) => void; postMessage(result: unknown, give: Transferable[]): void };
helper.onmessage = event => {
    const job = event.data;
    if (job.land === 'wide') {
        const light = workOutWideLand(job);
        helper.postMessage(light, [light.sun.buffer, light.sky.buffer]);
        return;
    }
    const result = workOutLand(job), { light, macro: m } = result;
    helper.postMessage(result, [light.sun.buffer, light.sky.buffer, m.normal.buffer, m.rock.buffer, m.rockAmounts.buffer]);
};
