// --------------------------------------------------
// MEGA JUMP LANDING
// Shapes the landing slope of the Mega Jump so that a skier lands
// about equally softly at ANY take-off speed in the normal range.
//
// How: we "throw" a skier off the lip at many different speeds and
// follow each flight path. Then we build the landing from the lip
// downwards, a little piece at a time. At each spot we look at which
// flight lands there and tilt the snow so that flight meets the slope
// at a shallow angle (a small "impact" into the snow). Faster skiers
// land further down, where the slope is steeper, just like on a real
// big-air jump.
// --------------------------------------------------

// These match the player's physics in player.ts (copied here because
// the world is built before the player code runs)
const GRAVITY = 9.81;
const AIR_DRAG = 0.0020;

export const MEGA_LIP_ANGLE = 3;      // degrees the lip points upwards
const TARGET_IMPACT = 8;              // m/s into the snow (clean landing is < 10)
const MIN_ANGLE = 22;                 // the knuckle just after the lip
const MAX_ANGLE = 45;                 // steepest part of the landing
const STEP = 0.5;                     // metres per piece of the landing
export const MEGA_LANDING_LENGTH = 150;

const TIME_STEP = 0.004;
const toRadians = (degrees: number) => degrees * Math.PI / 180;

// For one take-off speed: the height and velocity of the flight as it
// passes each STEP of distance from the lip
function flightPath(speed: number, lipAngle: number, pieces: number) {
    const heights = new Float32Array(pieces).fill(-Infinity);
    const vxs = new Float32Array(pieces);
    const vys = new Float32Array(pieces);
    let x = 0, y = 0, vx = speed, vy = speed * Math.tan(lipAngle), next = 0;

    while (next < pieces && y > -400) {
        vx -= AIR_DRAG * vx * vx * TIME_STEP;
        vy -= GRAVITY * TIME_STEP;
        x += vx * TIME_STEP;
        y += vy * TIME_STEP;
        while (next < pieces && x >= (next + 1) * STEP) {
            heights[next] = y; vxs[next] = vx; vys[next] = vy;
            next++;
        }
    }
    return { heights, vxs, vys };
}

// Returns the drop per metre of the landing for each STEP after the lip
function designLanding(): Float32Array {
    const pieces = Math.ceil(MEGA_LANDING_LENGTH / STEP);
    const lipAngle = toRadians(MEGA_LIP_ANGLE);

    // Flights at 0.5 to 50 m/s (2 to 180 km/h), slowest first
    const flights = [];
    for (let speed = 0.5; speed <= 50; speed += 0.25) flights.push(flightPath(speed, lipAngle, pieces));

    const slopes = new Float32Array(pieces);
    let groundY = 0;

    for (let i = 0; i < pieces; i++) {
        // The slowest flight that is still above the snow here lands here
        const flight = flights.find(f => f.heights[i] >= groundY);
        let angle = toRadians(MAX_ANGLE);

        if (flight) {
            const vx = flight.vxs[i], vy = flight.vys[i];
            const speed = Math.hypot(vx, vy);
            const flightAngle = Math.atan2(-vy, vx);          // how steeply it is falling
            angle = flightAngle - Math.asin(Math.min(1, TARGET_IMPACT / speed));
            angle = Math.min(toRadians(MAX_ANGLE), Math.max(toRadians(MIN_ANGLE), angle));
        }

        slopes[i] = Math.tan(angle);
        groundY -= slopes[i] * STEP;
    }
    return slopes;
}

const landingSlopes = designLanding();

// Drop per metre of the landing, `distance` metres after the lip
export function megaLandingSlope(distance: number): number {
    const i = Math.min(landingSlopes.length - 1, Math.max(0, Math.floor(distance / STEP)));
    return landingSlopes[i];
}
