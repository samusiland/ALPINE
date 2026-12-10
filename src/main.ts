import './style.css';
import { app } from './engine';
import { showSpeed } from './hud';
import { createTerrain } from './terrain';
import { surfaceHeight, jumpRamps, pisteCenterX } from './world/heightfield';
import { createScenery } from './scenery';
import { createChairlift, updateChairlift } from './chairlift';
import { createSkier, updateSkierModel, updateSkierPosition } from './skier';
import { player, updatePlayer } from './player';
import { readInput } from './input';
import { createSnowSpray, updateSnowSpray } from './effects/snowSpray';
import { updateSkiTracks, resetSkiTracks } from './effects/skiTracks';
import { initCamera, updateCamera } from './camera';

// --------------------------------------------------
// ALPINE - main entry point
// Builds the world, then runs the game loop every frame.
// --------------------------------------------------

const buildStart = performance.now();

createTerrain();
createScenery();
createChairlift();
createSnowSpray();
createSkier();
initCamera();

console.log(`ALPINE: world built in ${Math.round(performance.now() - buildStart)} ms`);

// --------------------------------------------------
// GAME LOOP (runs once per frame; dt = seconds since last frame)
// --------------------------------------------------

app.on('update', (dt: number) => {
    updateChairlift(dt);

    const input = readInput();
    const frame = updatePlayer(dt, input);

    // Start a fresh ski track after a jump or a restart
    if (frame.landedThisFrame || frame.resetThisFrame) {
        resetSkiTracks();
    }

    updateSkierModel(dt, frame.steering, frame.braking, frame.hockeyStopping);

    const onSnow = !player.airborne;

    if (onSnow) {
        updateSkiTracks();
    }

    updateSnowSpray(dt, onSnow, frame.steering, frame.braking, frame.hockeyStopping);

    updateCamera(dt);
    showSpeed(player.speed);
});

// Initial placement
updateSkierPosition();

// Developer helper: lets test scripts read the game state in `npm run dev`.
// It is left out of the real build.
if (import.meta.env.DEV) {
    (window as unknown as { alpine: unknown }).alpine = { player, surfaceHeight, jumpRamps, pisteCenterX };
}

// Start the game after everything is initialized
app.start();
