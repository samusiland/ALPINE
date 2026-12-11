import './style.css';
import { app, sun } from './engine';
import { createWeather } from './weather';
import { createPostEffects, cameraFrame } from './postEffects';
import { showSpeed, showPiste } from './hud';
import { createTerrain } from './terrain';
import { surfaceHeight, jumpRamps, pisteCenterX, pisteAt } from './world/heightfield';
import { createScenery } from './scenery';
import { createParkFeatures } from './parkFeatures';
import { createChairlift, updateChairlift } from './chairlift';
import { createSkilifts, updateSkilifts } from './skilift';
import { createChalet } from './chalet';
import { createLiftAccess, updateLiftAccess, liftGatePoint } from './liftAccess';
import { createSkier, updateSkierModel, updateSkierPosition, skier } from './skier';
import { player, updatePlayer, resetPlayer } from './player';
import { readInput } from './input';
import { createSnowSpray, updateSnowSpray } from './effects/snowSpray';
import { createSkiTracks, updateSkiTracks, resetSkiTracks } from './effects/skiTracks';
import { initCamera, updateCamera, snapCamera } from './camera';
import { initMenu, isMenuOpen } from './menu';
import { initPisteMap, isPisteMapOpen, updatePisteMap } from './pisteMap';
import { updateAudio, audioLevels } from './audio';

// --------------------------------------------------
// ALPINE - main entry point
// Builds the world, then runs the game loop every frame.
// --------------------------------------------------

const buildStart = performance.now();

createWeather();     // sky, sunlight, haze and falling snow
createPostEffects();
createTerrain();
createScenery();
createParkFeatures();
createChairlift();
createSkilifts();
createChalet();
createLiftAccess();
createSnowSpray();
createSkiTracks();
createSkier();
initCamera();

// Pause menu (ESC). Its RESTART button starts a fresh run.
initMenu(() => {
    resetPlayer();
    resetSkiTracks();
    snapCamera();
});

// Piste map (M). It can't open on top of the pause menu.
initPisteMap(() => !isMenuOpen());

console.log(`ALPINE: world built in ${Math.round(performance.now() - buildStart)} ms`);

// --------------------------------------------------
// GAME LOOP (runs once per frame; dt = seconds since last frame)
// --------------------------------------------------

app.on('update', (dt: number) => {
    // While the menu is open the game is paused: only the camera moves
    // The piste map pauses the game too; it moves the camera itself
    if (isPisteMapOpen()) {
        updatePisteMap(dt);
        updateAudio(dt, null);
        return;
    }

    if (isMenuOpen()) {
        updateCamera(dt, true);
        updateAudio(dt, null);   // paused: sounds fade out
        return;
    }

    const input = readInput();

    // The chairlift runs first: it moves the player while they ride it
    updateChairlift(dt, input);
    updateSkilifts(dt, input);
    const frame = updatePlayer(dt, input);
    // Netting, access gates and the moving carpet at the lift bottom
    updateLiftAccess(dt);

    // Tracks only exist on the snow: break the track while in the air
    // (any jump or bump), on the chairlift and after a restart
    if (player.airborne || player.riding || player.onCarpet || player.sliding >= 0 || frame.landedThisFrame || frame.resetThisFrame) {
        resetSkiTracks();
    }

    if (frame.resetThisFrame) {
        snapCamera();
    }

    updateSkierModel(dt, frame.steering, frame.braking, frame.hockeyStopping);

    const onSnow = !player.airborne && !player.riding && player.sliding < 0;

    if (onSnow) {
        updateSkiTracks(frame.braking, frame.hockeyStopping);
    }

    updateSnowSpray(dt, onSnow, frame.steering, frame.braking, frame.hockeyStopping, frame.landedThisFrame);

    updateCamera(dt, false);
    // The speedometer is only for skiing, not for the lift or the carpet
    showSpeed(player.speed, !player.riding && !player.onCarpet && player.towed < 0);
    showPiste(pisteAt(player.x, player.z));
    updateAudio(dt, frame);
});

// Initial placement
updateSkierPosition();

// Developer helper: lets test scripts read the game state in `npm run dev`.
// It is left out of the real build.
if (import.meta.env.DEV) {
    (window as unknown as { alpine: unknown }).alpine = { player, surfaceHeight, jumpRamps, pisteCenterX, skier, app, cameraFrame, sun, liftGatePoint, audioLevels };
}

// Start the game after everything is initialized
app.start();
