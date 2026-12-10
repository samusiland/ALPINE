import { showTrick, showScore } from './hud';

// --------------------------------------------------
// LANDINGS AND TRICK SCORING
// Called once when the skier touches down after a jump.
// --------------------------------------------------

export type LandingQuality = 'clean' | 'sketchy' | 'crash';

// How hard the skier hits the snow (m/s straight into the slope).
// Landing on the downslope of a jump gives a small number;
// overshooting onto flat snow gives a big one.
const SKETCHY_IMPACT = 10;
const CRASH_IMPACT = 15;

// How far (degrees) a spin can be from a whole 180 before it goes wrong
const SKETCHY_ROTATION_ERROR = 25;
const CRASH_ROTATION_ERROR = 50;

let totalScore = 0;

function spinScore(halfTurns: number): number {
    if (halfTurns === 1) return 100;
    if (halfTurns === 2) return 250;
    if (halfTurns === 3) return 450;
    if (halfTurns === 4) return 700;
    return 700 + (halfTurns - 4) * 200;
}

export function judgeLanding(airRotation: number, impact: number): LandingQuality {
    const spin = Math.abs(airRotation);
    const halfTurns = Math.round(spin / 180);
    const rotationError = Math.abs(spin - halfTurns * 180);

    let quality: LandingQuality = 'clean';

    if (rotationError > CRASH_ROTATION_ERROR || impact > CRASH_IMPACT) {
        quality = 'crash';
    } else if (rotationError > SKETCHY_ROTATION_ERROR || impact > SKETCHY_IMPACT) {
        quality = 'sketchy';
    }

    if (quality === 'crash') {
        showTrick('CRASHED!');
        return quality;
    }

    if (halfTurns >= 1) {
        let trickScore = spinScore(halfTurns);

        if (quality === 'sketchy') {
            trickScore = Math.round(trickScore / 2);
        }

        totalScore += trickScore;
        showScore(totalScore);

        const suffix = quality === 'sketchy' ? '  (SKETCHY)' : '';
        showTrick(`${halfTurns * 180}° SPIN  +${trickScore}${suffix}`);
    } else if (quality === 'sketchy') {
        showTrick('SKETCHY LANDING');
    }

    return quality;
}
