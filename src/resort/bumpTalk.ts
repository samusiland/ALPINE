// --------------------------------------------------
// WHAT THEY SHOUT WHEN YOU SKI INTO THEM
// Zermatt is full of people from everywhere: somebody you knock over
// has something to say, and it's hardly ever the same thing. It depends
// on who it is (a grown-up, a child from the ski school, a teacher), how
// fast you were, and whether you've been doing it a lot.
// --------------------------------------------------

export type Bumped = 'adult' | 'kid' | 'instructor';

const LINES: Record<Bumped | 'fast' | 'again' | 'class', string[]> = {
    adult: [
        'HEY! WATCH WHERE YOU\'RE GOING!', 'EXCUSE YOU!', 'I WAS STANDING HERE FIRST!', 'MY SUNGLASSES!', 'NOT AGAIN...',
        'THE DOWNHILL SKIER HAS PRIORITY!', 'I PAID GOOD MONEY FOR THIS LESSON!', 'SNOW. DOWN. MY. NECK.', 'AND I WAS DOING SO WELL!',
        'DID ANYBODY FILM THAT?', 'BRAKES! THEY\'RE CALLED BRAKES!', 'MY HOT CHOCOLATE!', 'I ONLY JUST GOT UP!', 'THERE ARE 360 KM OF PISTES!',
        'PASS AUF, HE!', 'SPINNSCH?', 'ACHTUNG!', 'GAHT\'S NO?', 'MAIS ÇA VA PAS, NON?', 'ATTENTION!', 'OH LÀ LÀ!', 'MA DAI!', 'MAMMA MIA!', 'PIANO, PIANO!'
    ],
    kid: [
        'MUUUM!', 'AGAIN! AGAIN!', 'THAT\'S NOT A SNOWPLOUGH!', 'I\'M TELLING THE TEACHER!', 'YOU\'RE WORSE THAN ME!', 'MY POMPOM!',
        'I WANT A HOT CHOCOLATE NOW.', 'THAT WAS COOL!', 'YOU HAVE TO SAY SORRY!', 'PIZZA! PIZZA! MAKE A PIZZA!'
    ],
    instructor: [
        'NOT IN FRONT OF THE CHILDREN!', 'YOU. MY CLASS. TOMORROW, 9 O\'CLOCK.', 'AND THAT, KIDS, IS HOW YOU DON\'T DO IT.', 'BEND YOUR KNEES! AND LOOK AHEAD!',
        'TWENTY YEARS OF TEACHING, AND NOW THIS!', 'I CAN OFFER YOU A PRIVATE LESSON!'
    ],
    // (hit really fast)
    fast: [
        'ARE YOU TRAINING FOR THE LAUBERHORN?!', 'WHERE DID YOU COME FROM?!', 'THIS ISN\'T A RACE COURSE!', 'DID A TRAIN JUST HIT ME?', 'SLOW DOWN, FOR HEAVEN\'S SAKE!', 'I SAW MY WHOLE LIFE GO BY!'
    ],
    // (one after another)
    again: [
        'THAT ONE\'S KNOCKING EVERYBODY OVER!', 'SOMEBODY CALL THE PISTE PATROL!', 'IT\'S YOU AGAIN!', 'WE\'RE NOT BOWLING PINS!', 'I\'M TAKING THE TRAIN DOWN!'
    ],
    class: ['THE WHOLE CLASS! REALLY?', 'EVERYBODY UP! AND WAVE GOODBYE.', 'STRIKE. VERY FUNNY.']
};

const FAST = 16;                    // m/s
const LOTS = 3, LATELY = 40;        // this many in the last so many seconds
let lately: number[] = [];
const said: string[] = [];          // (the last ones: not those again)

function pick(list: string[]): string {
    const fresh = list.filter(l => !said.includes(l));
    const from = fresh.length ? fresh : list;
    const line = from[Math.floor(Math.random() * from.length)];
    said.push(line);
    if (said.length > 14) said.shift();
    return `“${line}”`;
}

export function bumpedLine(who: Bumped, speed: number): string {
    const now = performance.now() / 1000;
    lately = lately.filter(t => now - t < LATELY);
    lately.push(now);
    if (who === 'adult' && lately.length >= LOTS && Math.random() < 0.35) return pick(LINES.again);
    if (who === 'adult' && speed > FAST && Math.random() < 0.6) return pick(LINES.fast);
    return pick(LINES[who]);
}

export function wholeClassLine(): string {
    return pick(LINES.class);
}
