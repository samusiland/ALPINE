import './style.css';
import { app, sun } from './engine';
import { createWeather } from './weather';
import { createPostEffects, cameraFrame } from './postEffects';
import { showSpeed, showPiste, showAltitude, showControls, showSnow, showTrick, screenBusy, updateControlsFade } from './hud';
import { updateGlider } from './glider';
import { updateRocket } from './rocket';
import { updateYardSale, yardSaleBlocked } from './yardSale';
import { fall, fallTime } from './falls';
import { updateWingsuit } from './wingsuit';
import { career, updateCareer } from './career';
import { updateSkillChain } from './skillChain';
import { updateFirstSteps, updateFirstMinute, firstSteps, showWelcome, welcomeShowing, offerCareer } from './firstSteps';
import { earnSpin } from './rewardSpins';
import { earn, hubPageHtml } from './career';
import { applyGraphics, updateGraphics } from './graphicsQuality';
import { updateDaily } from './dailyChallenges';
import { offPisteAmount } from './world/heightfield';
import { rideName } from './hud';
import { pisteAt, noSnowAt } from './world/ground';
import { snowHere } from './snowConditions';
import type { World } from './worldModule';
import { createSkier, updateSkierModel, updateSkierPosition, skier } from './skier';
import { player, updatePlayer, resetPlayer, restartRun, type PlayerFrame } from './player';
import { readInput } from './input';
import { createSnowSpray, updateSnowSpray } from './effects/snowSpray';
import { createSkiTracks, updateSkiTracks, resetSkiTracks } from './effects/skiTracks';
import { createFallMarks, updateFallMarks } from './effects/fallMarks';
import { initCamera, updateCamera, snapCamera, helmetOff } from './camera';
import { initMenu, isMenuOpen, openHub, onRunOfTheDay } from './menu';
import { applyEquippedSkis } from './skiDesign';
import { updateAudio, audioLevels } from './audio';
import { isPhotoMode, updatePhotoMode } from './photoMode';
import { isReplay, onReplayRefused, recordReplay, updateReplay } from './replay';
import { challengeFromAddress } from './challengeLink';
import { TODAY_HASH } from './runOfTheDay';

// --------------------------------------------------
// ALPINE - main entry point
// Loads a world, then runs the game loop every frame.
//
// Which world: a real ski resort (default: Zermatt), or the classic
// made-up mountain with ?resort=classic in the address.
// --------------------------------------------------

const buildStart = performance.now();
const resortName = new URLSearchParams(location.search).get('resort') ?? 'zermatt';

// "Loading..." message while the world is downloaded and built
// (it's already up: index.html shows it before this code has arrived)
const loading = document.querySelector<HTMLDivElement>('#loading') ?? (() => {
    const element = document.createElement('div');
    element.className = 'loading-screen';
    element.innerHTML = `<div class="loading-title">ALPINE<span>.</span></div><div class="loading-bar"><div class="loading-fill"></div></div><div class="loading-text">LOADING</div>`;
    document.body.appendChild(element);
    return element;
})();
// The bar: how many of the build's steps are done (the count remembered
// from the last time, so it fills evenly)
const STEPS_KEY = 'alpine-load-steps';
const expectedSteps = Math.max(5, Number(localStorage.getItem(STEPS_KEY)) || 20);
let stepsDone = 0;
const fill = loading.querySelector<HTMLDivElement>('.loading-fill');
const showProgress = (share: number) => { if (fill) fill.style.width = `${Math.round(Math.min(0.98, share) * 100)}%`; };
showProgress(0.08);
// (each step's time goes to the console, to see what loading spends it on)
let stepName = 'start', stepAt = performance.now();
const loadTimes: string[] = [];
const showLoading = (text: string) => {
    const now = performance.now();
    loadTimes.push(`${stepName} ${Math.round(now - stepAt)}`);
    stepName = text; stepAt = now;
    loading.querySelector('.loading-text')!.textContent = text.toUpperCase();
    stepsDone++;
    showProgress(0.08 + 0.92 * stepsDone / expectedSteps);
};

const world: World = resortName === 'classic'
    ? (await import('./classic')).world
    : (await import('./resort/resortGame')).createResortWorld(resortName);

createWeather();     // sky, sunlight, haze and falling snow
createPostEffects();
applyGraphics();         // (AUTO, HIGH, BALANCED or FAST: graphicsQuality.ts)
try {
    await world.build(showLoading);
} catch (error) {
    showLoading(`Could not load "${resortName}": ${(error as Error).message}`);
    throw error;
}
resetPlayer();       // stand at the start of the loaded world
createSnowSpray();
createSkiTracks();
createFallMarks();
createSkier();
applyEquippedSkis();     // (your skis: their size and design, skiDesign.ts)
initCamera();

// Pause menu (ESC). Its RESTART button starts a fresh run.
initMenu(() => {
    restartRun();
    resetSkiTracks();
    snapCamera();
});

try { localStorage.setItem(STEPS_KEY, String(stepsDone)); } catch { /* private mode: fine */ }
loading.remove();
// Opened from a friend's challenge link: straight to its start. Otherwise
// the career hub first, where the world has one (the resort)
// (brand new: a one-click welcome instead, and straight onto the snow;
// the career is offered after the first run: firstSteps.ts)
const challenge = await challengeFromAddress();
// (a shared Run of the Day link: straight into it)
onRunOfTheDay(() => world.startRunOfTheDay?.() ?? false);
// (a link opened in a tab that already has the game: load it again)
window.addEventListener('hashchange', () => { if (/^#(beat=|today$)/.test(location.hash)) location.reload(); });
const today = location.hash === `#${TODAY_HASH}`;
if (today) history.replaceState(null, '', location.pathname + location.search);
const brandNew = firstSteps() === 0 && (career.stats?.metres ?? 0) < 1;
if (!(challenge && world.startChallenge?.(challenge)) && !(today && world.startRunOfTheDay?.())) {
    if (brandNew && hubPageHtml() !== null) showWelcome(() => snapCamera());
    else openHub();
}
loadTimes.push(`${stepName} ${Math.round(performance.now() - stepAt)}`);
console.log(`ALPINE: world built in ${Math.round(performance.now() - buildStart)} ms (${loadTimes.join(' · ')})`);

// --------------------------------------------------
// GAME LOOP (runs once per frame; dt = seconds since last frame)
// --------------------------------------------------

// A safety net: if one part of the game fails, the rest carries on (the
// skier, the camera, the world keep moving) instead of everything
// freezing; the error is written to the browser's console once
const failed = new Set<string>();
function safely(name: string, step: () => void) {
    try {
        step();
    } catch (error) {
        if (!failed.has(name)) {
            failed.add(name);
            console.error(`ALPINE: ${name} failed (the game carries on without it this frame)`, error);
        }
    }
}

// ...and if the skier's position ever stops being a number (a bad
// calculation), put them back where they last were
const lastGood = { x: 0, y: 0, z: 0, heading: 0 };
function checkPlayer() {
    const ok = [player.x, player.y, player.z, player.heading, player.speed, player.verticalVelocity].every(Number.isFinite);
    if (ok) {
        lastGood.x = player.x; lastGood.y = player.y; lastGood.z = player.z; lastGood.heading = player.heading;
        return;
    }
    console.error('ALPINE: the skier\'s position went wrong; put back');
    Object.assign(player, { x: lastGood.x, y: lastGood.y, z: lastGood.z, heading: lastGood.heading, speed: 0, verticalVelocity: 0, walkSpeed: 0, airRotation: 0, flipRotation: 0 });
    // (and any other number of theirs that went wrong with it, or it
    // would go wrong again next frame)
    const numbers = player as unknown as Record<string, unknown>;
    for (const key of Object.keys(numbers)) {
        if (typeof numbers[key] === 'number' && !Number.isFinite(numbers[key])) numbers[key] = 0;
    }
    snapCamera();
}

app.on('update', (dt: number) => {
    // AUTO graphics: a step down when the frame rate drops (graphicsQuality.ts)
    safely('the graphics quality', () => updateGraphics(isMenuOpen() || welcomeShowing()));

    // While the menu is open the game is paused: only the camera moves
    // The piste map pauses the game too; it moves the camera itself
    if (world.mapOpen()) {
        world.updateMap(dt);
        updateAudio(dt, null);
        return;
    }

    // the first welcome: the skier waits at the top of the first run
    if (welcomeShowing()) {
        safely('the skier model', () => updateSkierModel(dt, 0, false, false));       // (standing ready, not a heap of joints)
        updateCamera(dt, false);
        safely('the paused world', () => world.whilePaused?.());
        updateAudio(dt, null);
        return;
    }

    if (isMenuOpen()) {
        updateCamera(dt, true);
        // (the start screen's tour flies round the mountains: their detail follows it)
        safely('the paused world', () => world.whilePaused?.());
        updateGlider(0);         // (the wing's lines are drawn every frame: keep them, frozen)
        updateAudio(dt, null);   // paused: sounds fade out
        return;
    }

    // Photo mode (P): the game stops, the camera is free
    if (isPhotoMode()) {
        helmetOff();
        safely('photo mode', () => updatePhotoMode(dt));
        updateGlider(0);
        updateAudio(dt, null);
        return;
    }

    // Replay (L): the game stops, the last stretch of skiing plays again
    if (isReplay()) {
        helmetOff();
        safely('the replay', () => updateReplay(dt));
        updateGlider(0);
        updateAudio(dt, null);
        return;
    }

    const input = readInput();

    // (a really big crash: a moment of slow motion, never in a race)
    dt *= fallTime(dt, !yardSaleBlocked());

    // The lifts run first: they move the player while they ride them
    safely('the world (before you)', () => world.beforePlayer(dt, input));
    let frame: PlayerFrame = { steering: 0, braking: false, hockeyStopping: false, landedThisFrame: false, resetThisFrame: false };
    safely('the skier', () => { frame = updatePlayer(dt, input); });
    checkPlayer();
    safely('the world (after you)', () => world.afterPlayer(dt));

    // Tracks only exist on the snow: break the track while in the air
    // (any jump or bump), on the chairlift and after a restart
    // (and while the skis are off: on foot, or lost in a big fall)
    const skisOff = player.onFoot || player.gearScattered;
    if (player.airborne || player.riding || player.onCarpet || player.sliding >= 0 || skisOff || frame.landedThisFrame || frame.resetThisFrame) {
        resetSkiTracks();
    }

    if (frame.resetThisFrame) {
        snapCamera();
    }

    safely('the yard sale', () => updateYardSale(dt));
    safely('the skier model', () => updateSkierModel(dt, frame.steering, frame.braking, frame.hockeyStopping));
    safely('the wing', () => updateGlider(dt));
    safely('the rocket', () => updateRocket(dt));
    safely('the wingsuit', () => updateWingsuit(dt));

    const onSnow = !player.airborne && !player.riding && player.sliding < 0 && !player.onFoot;

    // (lying in the snow it's your body that leaves the mark, not the skis)
    if (fall.down > 0) resetSkiTracks();
    safely('the marks of a fall', updateFallMarks);
    if (onSnow && !player.gearScattered && fall.down === 0) {
        safely('the ski tracks', () => updateSkiTracks(frame.braking, frame.hockeyStopping));
    }

    safely('the snow spray', () => updateSnowSpray(dt, onSnow, frame.steering, frame.braking, frame.hockeyStopping, frame.landedThisFrame));

    safely('the camera', () => updateCamera(dt, false));
    // The speedometer is only for skiing, not for the lift or the carpet
    const onRide = player.riding || player.onCarpet || player.towed >= 0;
    showSpeed(player.speed, !onRide);
    showControls(onRide ? 'ride' : player.wingsuit ? 'suit' : player.gliding ? 'fly' : player.climbing ? 'climb' : player.skinning ? 'tour' : player.sledding ? 'sled' : player.onFoot ? 'walk'
        : player.airborne && player.heightAboveGround > 25 ? 'high' : player.speed < 1.5 && !player.airborne ? 'still' : 'ski', { snow: !player.onFoot || !noSnowAt(player.x, player.z) });
    // (the keys fade out while you're under way: on a ride you're always under way)
    updateControlsFade(dt, onRide || player.airborne || player.speed > 1.5);
    // (under the wing, in a taxi or indoors you aren't on a piste, whatever is below)
    const place = player.wingsuit ? `Wingsuit · ${Math.round(player.heightAboveGround)} m above the ground` : player.gliding ? 'Gliding' : player.inHeli ? 'Helicopter' : player.inTaxi ? 'Taxi' : world.placeAt?.(player.x, player.z) ?? '';
    const piste = player.gliding || player.wingsuit || player.inTaxi || player.indoors ? null : pisteAt(player.x, player.z);
    showPiste(piste, place);
    // the snow under your skis (corduroy, ice, slush...)
    const onTheSnow = !onRide && !player.indoors && !player.gliding && !player.wingsuit && !player.inTaxi && !player.inHeli && !player.climbing && !noSnowAt(player.x, player.z);
    showSnow(onTheSnow ? snowHere(player.x, player.z).label : '');
    // The career: kilometres skied, top speed, pistes and lifts discovered
    updateCareer(dt, {
        skiing: onSnow && !onRide,
        speed: player.speed,
        piste: onSnow && piste ? piste.name : '',
        pisteKey: onSnow && piste ? (piste.key ?? piste.name) : '',
        lift: onRide ? rideName() : ''
    });
    // Skill chains: speed, carves, air, near misses, powder (and tricks)
    updateSkillChain(dt, {
        skiing: !onRide && !player.onFoot && !player.indoors && !player.sledding,
        onPiste: !!piste,
        offPiste: piste ? 0 : offPisteAmount(player.x, player.z)
    });
    // New to skiing: a word when you leave the piste or go fast (firstSteps.ts)
    updateFirstSteps(dt, {
        skiing: !onRide && !player.onFoot && !player.indoors && !player.sledding && !player.airborne && player.crashTimer <= 0,
        onPiste: !!piste,
        kmh: player.speed * 3.6
    }, text => showTrick(text, 4));
    // the first minute: a jump to try, a reward for landing it, and the
    // career offered after the first run
    updateFirstMinute(dt, {
        skiing: !onRide && !player.onFoot && !player.indoors && !player.sledding && player.crashTimer <= 0,
        airborne: player.airborne,
        landed: frame.landedThisFrame,
        crashed: player.crashTimer > 0
    }, text => showTrick(text, 4), {
        firstJump: () => {
            showTrick('YOUR FIRST JUMP! +CHF 50 AND A FREE REWARD SPIN', 4);
            earn(50, 20, 'FIRST JUMP');
            earnSpin('YOUR FIRST JUMP');
        },
        firstRun: () => offerCareer(() => openHub(), () => screenBusy() || isMenuOpen())
    });
    updateDaily(dt);
    safely('the replay', () => recordReplay(dt));
    showAltitude(player.y + world.altitudeOffset, dt);
    updateAudio(dt, frame);
});

onReplayRefused(text => showTrick(text, 2));

// Initial placement
updateSkierPosition();

// Developer helper: lets test scripts read the game state in `npm run dev`.
// It is left out of the real build.
if (import.meta.env.DEV) {
    (window as unknown as { alpine: unknown }).alpine = { player, skier, app, cameraFrame, sun, audioLevels, career, ...world.devHelpers };
}

// Start the game after everything is initialized
app.start();
