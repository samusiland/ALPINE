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
        <div class="logo">ALPINE<span>.</span></div>
        <div class="speed-panel">
            <div class="speed-number" id="speed">0</div>
            <div class="speed-unit">KM/H</div>
        </div>
        <div class="trick-display" id="trick"></div>
        <div class="score-display" id="score"></div>
        <div class="instructions">
            W / ↑ &nbsp; TUCK / PUSH<br>
            S / ↓ &nbsp; BRAKE (+ TURN = HOCKEY STOP)<br>
            A D / ← → &nbsp; TURN · SPIN IN AIR<br>
            SPACE &nbsp; JUMP<br>
            R &nbsp; RESTART RUN
        </div>
        <div class="status">MOUNTAIN RUN &nbsp; • &nbsp; PROTOTYPE 01</div>
    </div>
`;

// The canvas the 3D game is drawn into
export const canvas = document.querySelector<HTMLCanvasElement>('#gameCanvas')!;

const speedDisplay = document.querySelector<HTMLDivElement>('#speed')!;
const trickDisplay = document.querySelector<HTMLDivElement>('#trick')!;
const scoreDisplay = document.querySelector<HTMLDivElement>('#score')!;

// speed is in metres per second; the display shows km/h
export function showSpeed(speed: number) {
    speedDisplay.textContent = Math.round(speed * 3.6).toString();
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

export function showScore(totalScore: number) {
    scoreDisplay.textContent = `TOTAL SCORE: ${totalScore}`;
}
