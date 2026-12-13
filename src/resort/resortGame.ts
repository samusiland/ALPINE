import { cameraEntity, sun } from '../engine';
import type { World } from '../worldModule';
import { loadResort } from './load.ts';
import { ResortGround } from './resortGround.ts';
import { ResortTerrain } from './resortTerrain.ts';
import { createBackdrop } from './resortBackdrop.ts';
import { createMacroMaps } from './macroMaps.ts';
import { ResortForest } from './resortForest.ts';
import { setWorldScale } from '../weather';
import { ResortMap } from './resortMap.ts';
import { bakeTerrainLight, gridSampler } from './terrainLight.ts';
import { createRockTextures } from './rockTexture.ts';
import { createVillage } from './resortVillage.ts';
import { MiniMap } from './miniMap.ts';
import { ResortRailways } from './resortRailways.ts';
import { ResortCarpets } from './resortCarpets';
import { PisteMarkers } from './resortMarkers.ts';
import { ResortSkiers } from './resortSkiers.ts';
import { ResortLifts } from './resortLifts.ts';

// --------------------------------------------------
// A REAL SKI RESORT
// Loads a baked resort (public/resorts/<name>/) and builds the world
// from it: the real mountains, pistes and (step by step) everything else.
// --------------------------------------------------

export function createResortWorld(slug: string): World {
    let ground: ResortGround;
    let terrain: ResortTerrain;
    let forest: ResortForest;
    let map: ResortMap;
    let miniMap: MiniMap;
    let railways: ResortRailways;
    let markers: PisteMarkers;
    let skiers: ResortSkiers;
    let carpets: ResortCarpets;
    let lifts: ResortLifts;

    return {
        async build(onProgress) {
            const resort = await loadResort(slug, onProgress);
            onProgress('Grooming the pistes');
            await nextFrame();
            ground = new ResortGround(resort);
            ground.register();

            onProgress('Building the mountains');
            await nextFrame();
            // A real mountain range is big: see much further, through
            // thinner haze, than in the classic valley
            cameraEntity.camera!.farClip = 70000;
            cameraEntity.camera!.nearClip = 0.4;
            // Afternoon sun from the south-west, fairly low: the slopes
            // you ski down (mostly facing north) are lit from the side,
            // which shows their shape (set before the sky is painted)
            sun.setEulerAngles(62, -45, 0);
            setWorldScale(0.45);
            onProgress('Planting the forests');
            await nextFrame();
            forest = new ResortForest(ground);

            // Shadows of the mountains and light from the sky, worked
            // out once (see terrainLight.ts)
            onProgress('Following the sun');
            await nextFrame();
            const started = performance.now();
            const toSun = sun.up.clone().normalize();
            const detailed = gridSampler(resort.terrain), wide = gridSampler(resort.backdrop);
            const heightAt = (x: number, z: number) => {
                const h = detailed(x, z);
                return Number.isNaN(h) ? wide(x, z) : h;
            };
            let highest = 0;
            for (const h of resort.terrain.heights) highest = Math.max(highest, h);
            for (const h of resort.backdrop.heights) highest = Math.max(highest, h);
            const t = resort.terrain, b = resort.backdrop;
            const LIGHT_SPACING = 20;
            const terrainLight = bakeTerrainLight({
                minX: t.minX, minZ: t.minZ, spacing: LIGHT_SPACING,
                columns: Math.floor((t.columns - 1) * t.spacing / LIGHT_SPACING) + 1,
                rows: Math.floor((t.rows - 1) * t.spacing / LIGHT_SPACING) + 1
            }, heightAt, highest, toSun);
            const backdropLight = bakeTerrainLight({
                minX: b.minX, minZ: b.minZ, spacing: b.spacing * 2,
                columns: Math.floor((b.columns - 1) / 2) + 1,
                rows: Math.floor((b.rows - 1) / 2) + 1
            }, wide, highest, toSun);
            console.log(`ALPINE: light baked in ${Math.round(performance.now() - started)} ms`);

            const rock = createRockTextures();
            const macro = createMacroMaps(ground, forest.density, terrainLight);
            forest.useMountainLight(macro);
            terrain = new ResortTerrain(ground, macro, rock);
            createBackdrop(resort.backdrop, terrain.extent, backdropLight, rock);
            // (the lifts go first: the village leaves their stations clear)
            onProgress('Building the lifts');
            await nextFrame();
            lifts = new ResortLifts(ground);
            onProgress('Laying the railways');
            await nextFrame();
            railways = new ResortRailways(ground, (x, z) => lifts.keepsClear(x, z));
            carpets = new ResortCarpets(ground);
            onProgress('Building the village');
            await nextFrame();
            createVillage(ground, macro, (x, z) => lifts.keepsClear(x, z) || railways.keepsClear(x, z) || carpets.keepsClear(x, z));
            onProgress('Planting the piste poles');
            await nextFrame();
            markers = new PisteMarkers(ground, macro);
            onProgress('Drawing the piste map');
            await nextFrame();
            map = new ResortMap(ground, forest.density);
            miniMap = new MiniMap(map);
            skiers = new ResortSkiers(ground);
        },

        // (the lifts run first: they move you while you ride them)
        beforePlayer(dt, input) {
            lifts.update(dt, input, cameraEntity.getPosition());
            railways.update(dt, input, cameraEntity.getPosition());
            carpets.update(dt, input);
            terrain.update(cameraEntity.getPosition());
            forest.update(cameraEntity.getPosition());
            markers.update(cameraEntity.getPosition());
        },

        // (after the player has moved, so a hit is checked where you are now)
        afterPlayer(dt) {
            skiers.update(dt);
            miniMap.update(dt);
        },

        mapOpen: () => map.isOpen(),
        updateMap: dt => map.update(dt),

        get devHelpers() {
            return { ground, terrain, forest, skiers, lifts, railways, carpets, miniMap, surfaceHeight: (x: number, z: number) => ground.surfaceHeight(x, z) };
        }
    };
}

// Lets the loading screen update before a long job
function nextFrame(): Promise<void> {
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
}
