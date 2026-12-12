// --------------------------------------------------
// HUD (heads-up display)
// The HTML text drawn on top of the 3D game:
// logo, speedometer, controls, trick name and score.
// --------------------------------------------------

const appElement = document.querySelector<HTMLDivElement>('#app');

if (!appElement) {
    throw new Error('Could not find the app element.');
}

appElement.innerHTML = `
    <canvas id="gameCanvas"></canvas>
    <div id="hud">
        <div class="screen-fade" id="fade"></div>
        <div class="logo">ALPINE<span>.</span></div>
        <div class="speed-panel" id="speedPanel">
            <div class="speed-number" id="speed">0</div>
            <div class="speed-unit">KM/H</div>
            <div class="piste-name" id="pisteName"></div>
        </div>
        <div class="trick-display" id="trick"></div>
        <div class="score-display" id="score"></div>
        <div class="hint-display" id="hint"></div>
        <div class="instructions">
            W / ↑ &nbsp; TUCK / PUSH<br>
            S / ↓ &nbsp; BRAKE (+ TURN = HOCKEY STOP)<br>
            A D / ← → &nbsp; TURN<br>
            SPACE &nbsp; HOLD TO LOAD, RELEASE TO JUMP<br>
            IN THE AIR: &nbsp; A D SPIN · W FRONTFLIP · S BACKFLIP · SHIFT GRAB<br>
            E &nbsp; RIDE THE CHAIRLIFT (E AGAIN TO SKIP THE RIDE)<br>
            M &nbsp; PISTE MAP<br>
            R &nbsp; RESTART RUN<br>
            ESC &nbsp; MENU
        </div>
        <div class="status">MOUNTAIN RUN &nbsp; • &nbsp; PROTOTYPE 01</div>
    </div>
`;

// The canvas the 3D game is drawn into
export const canvas = document.querySelector<HTMLCanvasElement>('#gameCanvas')!;

const speedDisplay = document.querySelector<HTMLDivElement>('#speed')!;
const speedPanel = document.querySelector<HTMLDivElement>('#speedPanel')!;
const pisteNameDisplay = document.querySelector<HTMLDivElement>('#pisteName')!;
const fadeLayer = document.querySelector<HTMLDivElement>('#fade')!;
const trickDisplay = document.querySelector<HTMLDivElement>('#trick')!;
const scoreDisplay = document.querySelector<HTMLDivElement>('#score')!;

// speed is in metres per second; the display shows km/h
// (hidden while riding the lift: the chair's speed isn't skiing speed)
export function showSpeed(speed: number, visible = true) {
    speedPanel.style.visibility = visible ? 'visible' : 'hidden';
    speedDisplay.textContent = Math.round(speed * 3.6).toString();
}

// Which piste the skier is on: a coloured dot and the name,
// or OFF-PISTE (null) in the powder between the runs
const PISTE_DOT_COLORS = { green: '#2aa84a', blue: '#2f6fe8', red: '#e0352a', black: '#111', park: '#f28a1e', route: '#f2b21e' };
let shownPiste = '';
export function showPiste(piste: { name: string; difficulty: keyof typeof PISTE_DOT_COLORS } | null) {
    const key = piste ? piste.name : 'OFF';
    if (key === shownPiste) return;
    shownPiste = key;
    pisteNameDisplay.innerHTML = piste
        ? `<span class="piste-dot" style="background:${PISTE_DOT_COLORS[piste.difficulty]}"></span>${piste.name.toUpperCase()}`
        : 'OFF-PISTE';
}

// Darkens the whole screen: 0 = normal, 1 = fully black
export function setFade(amount: number) {
    const opacity = Math.max(0, Math.min(1, amount)).toFixed(3);
    if (fadeLayer.style.opacity !== opacity) fadeLayer.style.opacity = opacity;
}

let trickClearTimer: number | undefined;

// Shows a message in the middle of the screen, which disappears after a few seconds
export function showTrick(text: string, seconds: number = 2.5) {
    trickDisplay.textContent = text;

    window.clearTimeout(trickClearTimer);
    trickClearTimer = window.setTimeout(() => {
        trickDisplay.textContent = '';
    }, seconds * 1000);
}

const hintDisplay = document.querySelector<HTMLDivElement>('#hint')!;

// A message that stays on screen while it applies (empty text hides it)
export function showHint(text: string) {
    if (hintDisplay.textContent !== text) hintDisplay.textContent = text;
}

export function showScore(runScore: number, bestScore: number) {
    scoreDisplay.textContent = runScore > 0 || bestScore > 0
        ? `SCORE ${runScore}   ·   BEST ${bestScore}`
        : '';
}
