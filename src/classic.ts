// --------------------------------------------------
// THE CLASSIC MOUNTAIN
//
// The original made-up resort (open the game with ?resort=classic):
// one valley with the Mountain Run, side pistes, the snowpark, the Mega
// Jump, the chairlift, two T-bars and the chalet.
// --------------------------------------------------

import './world/heightfield';       // builds the mountain and registers it as the ground
import { surfaceHeight, jumpRamps, pisteCenterX } from './world/heightfield';
import { createTerrain } from './terrain';
import { createScenery } from './scenery';
import { createParkFeatures } from './parkFeatures';
import { createChairlift, updateChairlift } from './chairlift';
import { createSkilifts, updateSkilifts } from './skilift';
import { createChalet } from './chalet';
import { createLiftAccess, updateLiftAccess, liftGatePoint } from './liftAccess';
import { initPisteMap, isPisteMapOpen, updatePisteMap } from './pisteMap';
import { isMenuOpen } from './menu';
import type { World } from './worldModule';
import type { PlayerInput } from './input';

export const world: World = {
    async build() {
        createTerrain();
        createScenery();
        createParkFeatures();
        createChairlift();
        createSkilifts();
        createChalet();
        createLiftAccess();
        // Piste map (M). It can't open on top of the pause menu.
        initPisteMap(() => !isMenuOpen());
    },

    // The lifts run first: they move the player while they ride them
    beforePlayer(dt: number, input: PlayerInput) {
        updateChairlift(dt, input);
        updateSkilifts(dt, input);
    },

    // Netting, access gates and the moving carpet at the lift bottom
    afterPlayer(dt: number) {
        updateLiftAccess(dt);
    },

    mapOpen: isPisteMapOpen,
    updateMap: updatePisteMap,

    // A made-up mountain: height 0 (just below the start) is called 2400 m
    altitudeOffset: 2400,

    devHelpers: { surfaceHeight, jumpRamps, pisteCenterX, liftGatePoint }
};
