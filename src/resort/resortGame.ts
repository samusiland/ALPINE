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
import { heightSampler, highestPoint, type HeightGrid } from './landMath.ts';
import { askAboutLand, askAboutWideLand } from './landHelper.ts';
import { createFacadeTextures } from './villageTextures.ts';
import { createRockTextures } from './rockTexture.ts';
import { createVillage } from './resortVillage.ts';
import type { WindowDetails } from './windowDetails.ts';
import { loadVillage, type VillageData } from './villageData.ts';
import { VillageStreets, StreetIndex, addChristmasSquare } from './villageStreets.ts';
import { VillagePeople } from './villagePeople.ts';
import { VillageTraffic } from './villageTraffic.ts';
import { findTreeCollision } from '../world/obstacles';
import { pisteAt, setNoSnow, noSnowAt } from '../world/ground';
import type { Point } from './types.ts';
import { MiniMap } from './miniMap.ts';
import { MapPin } from './mapPin.ts';
import { Directions } from './directions.ts';
import { ResortRailways } from './resortRailways.ts';
import { ResortCarpets } from './resortCarpets';
import { PisteMarkers } from './resortMarkers.ts';
import { ResortSkiers } from './resortSkiers.ts';
import { LiftQueues } from './liftQueues.ts';
import { ResortLifts } from './resortLifts.ts';
import { ResortRaces } from './resortRaces.ts';
import './careerHub.ts';      // the start screen (registers itself)
import { ResortShops } from './resortShops.ts';
import { ResortProperties } from './resortProperties.ts';
import { ResortHeli } from './resortHeli.ts';
import { ResortAvalanche } from './resortAvalanche.ts';
import { ResortParks, addParkPistes } from './resortPark.ts';
import { SledRuns, addSledPistes } from './sledRuns.ts';
import { IceFishing } from './iceFishing.ts';
import { GlacierPalace } from './glacierPalace.ts';
import { IgluDorf } from './igluDorf.ts';
import { setPhotoBlocked } from '../photoMode';
import { firstSteps, addStepNote, setCoachQuiet } from '../firstSteps';
import { Crevasses } from './crevasses.ts';
import { ResortSkiJump } from './skiJump.ts';
import { NightSky } from './nightSky.ts';
import { Wildlife } from './wildlife.ts';
import { SkiTours } from './skiTours.ts';
import { AvalancheRescue } from './avalancheRescue.ts';
import { MatterhornClimb } from './matterhornClimb.ts';
import { ResortRestaurants } from './resortRestaurants.ts';
import { ResortBorder } from './resortBorder.ts';
import { initBorder } from './border.ts';
import { ResortTaxis } from './resortTaxis.ts';
import { ResortJobs } from './resortJobs.ts';
import { Encounters } from './encounters.ts';
import { Terraces } from './terraces.ts';
import { VillageStreetLife } from './villageStreetLife.ts';
import { Challenges } from './challenges.ts';
import { Paragliders } from './paragliders.ts';
import { Snowmobiles } from './snowmobiles.ts';
import { Freeriders } from './freeriders.ts';
import { SunShadows, KEY_MINUTES } from './sunShadows.ts';
import { Daylight } from './daylight.ts';
import { slopeCrowd } from './liftHours.ts';
import { updateLampLights } from './nightLights.ts';
import { Snowcats } from './snowcats.ts';
import { MogulContest, setUpMogulCourse, type MogulCourse } from './mogulContest.ts';
import { SlopestyleContest } from './slopestyleContest.ts';
import { Training } from './training.ts';
import { WorldSounds } from './worldSounds.ts';
import { resetSkiTracks } from '../effects/skiTracks';
import { setLumpMaterial } from '../effects/fallMarks';
import { applyMountainLight } from './terrainMaterial.ts';
import { clockTotal, sunDirection, clockHeld } from '../dayClock';
import { setDaylight } from '../weather';
import { settings } from '../settings';
import { weatherAt, updateWeatherCycle, takeOvernightSnow } from '../weatherCycle';
import { enableSnowConditions } from '../snowConditions';
import { dangerLabel } from '../avalanche';
import { showTrick } from '../hud';
import { setPhotoSubjects } from '../photoBook';
import { photoSubjects } from './photoSpots.ts';
import * as pc from 'playcanvas';
import { setYardSaleBlocked } from '../yardSale';
import { setSkiSwapCheck } from '../equipment';
import { player } from '../player';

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
    let pin: MapPin;
    let railways: ResortRailways;
    let markers: PisteMarkers;
    let skiers: ResortSkiers;
    let queues: LiftQueues;
    let carpets: ResortCarpets;
    let lifts: ResortLifts;
    let village: VillageData;
    let streets: VillageStreets;
    let windowDetails: WindowDetails;
    let people: VillagePeople;
    let traffic: VillageTraffic;
    let races: ResortRaces;
    let mogulCourse: MogulCourse | null = null;
    let mogulContest: MogulContest | null = null;
    let slopestyle: SlopestyleContest | null = null;
    let training: Training;
    let shops: ResortShops;
    let properties: ResortProperties;
    let taxis: ResortTaxis;
    let heli: ResortHeli;
    let avalanche: ResortAvalanche;
    let parks: ResortParks;
    let sledRuns: SledRuns;
    let fishing: IceFishing;
    let palace: GlacierPalace;
    let iglu: IgluDorf;
    let crevasses: Crevasses;
    let skiJump: ResortSkiJump | null = null;
    let pausedAt = -Infinity;           // when a start screen or menu was last up
    let nightSky: NightSky;
    let restaurants: ResortRestaurants;
    let climb: MatterhornClimb;
    let wildlife: Wildlife;
    let tours: SkiTours;
    let rescue: AvalancheRescue;
    let border: ResortBorder;
    let jobs: ResortJobs;
    let encounters: Encounters;
    let terraces: Terraces;
    let streetLife: VillageStreetLife;
    let challenges: Challenges;
    let paragliders: Paragliders;
    let snowmobiles: Snowmobiles;
    let freeriders: Freeriders;
    let daylight: Daylight;
    let snowcats: Snowcats;
    let sounds: WorldSounds;
    let groomedDay = 0;
    let villageName = 'The';

    return {
        async build(onProgress) {
            // Things you don't see in the first seconds (the animals, the
            // paragliders, the terraces...) are built just after the game
            // starts, a few frames apart, so you're skiing sooner
            const later: ((() => void) | Generator<void>)[] = [];
            const resort = await loadResort(slug, onProgress);
            onProgress('Grooming the pistes');
            await nextFrame();
            // (the real snowparks: groomed areas on the piste map)
            addParkPistes(resort.slug, resort.origin, resort.pistes);
            // (and the real sled runs: narrow packed tracks)
            addSledPistes(resort.slug, resort.origin, resort.pistes);
            ground = new ResortGround(resort);
            // (new to skiing: a gentle first run, then the usual start)
            ground.beginner = () => firstSteps() < 2;
            if (slug === 'zermatt') addStepNote(2, 'R NOW RESTARTS AT GORNERGRAT');
            initBorder(resort.origin);
            villageName = resort.name.split(/\s[–-]\s/)[0];
            ground.register();
            // The village: its streets and the trodden snow between its
            // houses (before the terrain is built, so there are no drifts)
            village = await loadVillage(slug);
            markVillageSnow(ground, village);
            // (the streets cut level into the hillside, before the terrain is built)
            ground.levelStreets(village.streets.filter(s => nearHouses(ground, s.points)));
            // the parks' kickers, rails and boxes (before the terrain: the kickers are snow)
            parks = new ResortParks(ground);
            // the sled runs' racks and signs, and your sled
            sledRuns = new SledRuns(ground);
            fishing = new IceFishing(ground);
            // the igloo village beside it (between Rotenboden and Riffelberg)
            iglu = new IgluDorf(ground, sledRuns);
            // the ski jump's event hill at Sunnegga (its snow too, before the terrain)
            skiJump = resort.slug === 'zermatt' ? new ResortSkiJump(ground) : null;
            // the mogul contest's jumps on the Triftji (snow too, before the terrain)
            mogulCourse = setUpMogulCourse(ground);

            onProgress('Building the mountains');
            await nextFrame();
            // A real mountain range is big: see much further, through
            // thinner haze, than in the classic valley
            cameraEntity.camera!.farClip = 70000;
            cameraEntity.camera!.nearClip = 0.4;
            // The sun where it is at the game's start (dayClock.ts): the
            // first keyframe of the mountains' shadows is worked out for it
            const startKey = Math.floor(clockTotal() / KEY_MINUTES) * KEY_MINUTES;
            pointSun(sunDirection(startKey % 1440));
            setWorldScale(0.33);   // (clear, dry high-altitude air)
            onProgress('Planting the forests');
            await nextFrame();
            forest = new ResortForest(ground);

            // Shadows of the mountains, light from the sky and the pictures
            // of the ridges: worked out by a helper on another processor
            // core (landHelper.ts), while the lifts and railways are built
            const toSun = sun.up.clone().normalize();
            const { heightAt, wide } = heightSampler(resort.terrain, resort.backdrop);
            const plain = ({ minX, minZ, spacing, columns, rows, heights }: HeightGrid): HeightGrid => ({ minX, minZ, spacing, columns, rows, heights });
            const terrainGrid = plain(resort.terrain), backdropGrid = plain(resort.backdrop);
            const highest = highestPoint(terrainGrid, backdropGrid), sunAt = { x: toSun.x, y: toSun.y, z: toSun.z };
            const land = askAboutLand({ land: 'near', terrain: terrainGrid, backdrop: backdropGrid, ...ground.snowGrids(), forest: forest.density, highest, toSun: sunAt });
            const wideLand = askAboutWideLand({ land: 'wide', backdrop: backdropGrid, highest, toSun: sunAt });
            // (the lifts go first: the village leaves their stations clear)
            onProgress('Building the lifts');
            await nextFrame();
            lifts = new ResortLifts(ground);
            onProgress('Laying the railways');
            await nextFrame();
            railways = new ResortRailways(ground, (x, z) => lifts.keepsClear(x, z));
            carpets = new ResortCarpets(ground);
            onProgress('Following the sun');
            await nextFrame();
            const rock = createRockTextures();
            // the glaciers' crevasses (holes in the terrain's snow, walls under it)
            crevasses = new Crevasses(ground);
            forest.growTrees();
            const houseTextures = createFacadeTextures();
            const { light: terrainLight, macro: pictures } = await land;
            const backdropLight = await wideLand;

            // (and from now on they move with the sun: sunShadows.ts)
            const shadows = new SunShadows([
                { area: terrainLight, heightAt, first: terrainLight.sun },
                { area: backdropLight, heightAt: wide, first: backdropLight.sun }
            ], highest, startKey);
            daylight = new Daylight(shadows);
            // the moon in the sky, your headlamp after dark
            nightSky = new NightSky();
            // (the weather changes by itself from now on: weatherCycle.ts)
            settings.weather = weatherAt();
            setDaylight(look => daylight.setWeather(look));

            const macro = createMacroMaps(ground, pictures);
            macro.sun = shadows.map(0);
            forest.useMountainLight(macro);
            setLumpMaterial(looseSnow(macro));
            terrain = new ResortTerrain(ground, macro, rock);
            crevasses.enableHoles(terrain.material);
            crevasses.useMountainLight(macro);
            createBackdrop(resort.backdrop, terrain.extent, backdropLight, rock, shadows.map(1));
            onProgress('Building the village');
            await nextFrame();
            const streetList = village.streets.filter(s => nearHouses(ground, s.points));
            const { middle, church, windows } = createVillage(ground, macro, houseTextures, (x, z) => lifts.keepsClear(x, z) || railways.keepsClear(x, z) || carpets.keepsClear(x, z),
                new StreetIndex(streetList), village.places);
            windowDetails = windows;
            onProgress('Clearing the streets');
            await nextFrame();
            // (after the houses: lamps and lights go between them, not inside)
            streets = new VillageStreets(ground, macro, streetList, village.squares ?? []);
            if (streets.meshes) later.push(streets.meshes);
            const square = stationSquare(resort.railStops ?? []);
            if (square) addChristmasSquare(ground, macro, square);
            streetLife = new VillageStreetLife(ground, streets.index, village.places, middle,
                (x, z) => lifts.keepsClear(x, z) || railways.keepsClear(x, z) || carpets.keepsClear(x, z));
            people = new VillagePeople(ground, macro, streetList, middle);
            traffic = new VillageTraffic(ground, macro, streetList, middle);
            taxis = new ResortTaxis(ground, traffic, village.places, middle);
            onProgress('Planting the piste poles');
            await nextFrame();
            markers = new PisteMarkers(ground, macro);
            onProgress('Setting the race courses');
            await nextFrame();
            races = new ResortRaces(ground, macro);
            mogulContest = mogulCourse ? new MogulContest(ground, macro, mogulCourse) : null;
            // (the slopestyle contest in Zermatt's Gravity Park)
            const gravity = parks.parks.find(p => p.name === 'Gravity Park');
            slopestyle = gravity ? new SlopestyleContest(ground, macro, gravity, parks.kickerSpots, parks.features) : null;
            // (training sessions with a coach: drills on the mountain, training.ts)
            training = new Training(ground, macro, gravity ?? null, parks.kickerSpots);
            challenges = new Challenges(ground, parks.kickerSpots);
            skiJump?.build(macro);
            setYardSaleBlocked(() => races.active || !!mogulContest?.active || !!slopestyle?.active || training.active);
            setCoachQuiet(() => races.active || !!mogulContest?.active || !!slopestyle?.active || training.active);
            // (changing skis in the ski room: not mid-race, mid-air or on a lift)
            setSkiSwapCheck(() => races.active || mogulContest?.active || slopestyle?.active || training.active ? 'NOT DURING A RACE'
                : player.riding || player.inHeli || player.inTaxi ? 'NOT ON THE WAY UP'
                : player.airborne || player.speed > 1.5 ? 'STOP FIRST' : null);
            training.setBusy(() => races.active || !!mogulContest?.active || !!slopestyle?.active || jobs.busy || rescue.active);
            shops = new ResortShops(village.places);
            properties = new ResortProperties(ground, macro, streets.index, village.places, middle);
            onProgress('Drawing the piste map');
            await nextFrame();
            map = new ResortMap(ground, forest.density);
            if (skiJump) { const jump = skiJump; map.setJump({ point: jump.mapPoint, label: () => jump.mapLabel(), goToStart: () => jump.goToStart() }); }
            map.setVillage(streets.index.streets, village.places);
            map.setRaces(races);
            map.setProperties(properties);
            map.setTaxis(() => taxis.mapTaxis());
            map.setChallenges(() => challenges.mapList());
            pin = new MapPin(ground, new Directions(ground, lifts, railways));
            map.setPin(pin);
            miniMap = new MiniMap(map);
            onProgress('Sending skiers up the lifts');
            await nextFrame();
            skiers = new ResortSkiers(ground);
            // (the ski jump's rivals in a competition: one of the resort's skier figures)
            skiJump?.setPeople(() => skiers.makeAdult(7));
            queues = new LiftQueues(ground, lifts, skiers);
            // (the ski patrol about the pistes by day)
            later.push(() => { snowmobiles = new Snowmobiles(ground, skiers.pisteLines, (x, z) => skiers.closedAt(x, z)); });
            jobs = new ResortJobs(ground, skiers, village.places, middle);
            // (people on the pistes who need a hand)
            encounters = new Encounters(ground, skiers, village.places);
            // (the helicopter: after the village, so it lands clear of the houses)
            // roads and stations are bare ground: no skiing on them (a
            // piste that runs along a road still can be skied)
            setNoSnow((x, z) => {
                if (skiJump?.covers(x, z)) return '';           // (its snow lies over the road there)
                const road = streets.index.nearest(x, z, 10);
                const what = road && road.distance <= road.street.width / 2 + 0.5 ? 'THE ROAD'
                    : railways.atStation(x, z) ? 'THE STATION' : '';
                return what && !pisteAt(x, z) ? what : '';
            });
            onProgress('Fuelling the helicopter');
            await nextFrame();
            heli = new ResortHeli(ground, macro, (x, z) => lifts.keepsClear(x, z) || railways.keepsClear(x, z) || carpets.keepsClear(x, z) || !!streets.index.nearest(x, z, 12));
            heli.setMapPin(() => pin.target);
            // (on your penthouse's roof: in and out of your home)
            heli.setHome(then => properties.interior.leave(then));
            properties.interior.setHelicopter(() => heli.circles());
            // (now the helicopter can find a spot for your own helipad)
            properties.outside.refresh();
            avalanche = new ResortAvalanche(ground, () => heli.rescueSpot(), macro, rock);
            rescue = new AvalancheRescue(ground, avalanche, macro);
            // (P is the probe while you search for someone buried)
            setPhotoBlocked(() => rescue.active);
            jobs.setAvalanche(rescue, avalanche);
            map.setJob(() => rescue.mapTarget() ?? jobs.mapTarget() ?? encounters.mapTarget() ?? heli.mapTarget());
            onProgress('Opening the mountain restaurants');
            await nextFrame();
            restaurants = new ResortRestaurants(ground, village.places);
            // (the rescue flights: an injured skier, and the huts and stations to say where)
            heli.setRescueHelpers(() => skiers.makeAdult(5), restaurants.list.map(r => ({ name: r.name, x: r.x, z: r.z })));
            // the ice cave under the glacier at Klein Matterhorn
            later.push(() => { palace = new GlacierPalace(ground, lifts); });
            // (their terraces, busy at lunchtime)
            const terraceJob = (function* () {
                const t = new Terraces(ground, restaurants.list, (x, z) => lifts.keepsClear(x, z) || railways.keepsClear(x, z) || carpets.keepsClear(x, z));
                yield* t.setOut;
                terraces = t;
            })();
            // (tandem flights take off from the high stations and land by the village)
            later.push(() => { paragliders = new Paragliders(ground, restaurants.list.filter(r => /^(rothorn|gornergrat|riffelberg|sunnegga|blauherd)/i.test(r.name)), middle); });
            // (the Hörnli hut: where the climb up the Matterhorn starts)
            later.push(() => { climb = new MatterhornClimb(ground, macro, restaurants.list.find(r => /hörnli/i.test(r.name)) ?? null); });
            map.setGuide(() => climb?.meetingPoint() ?? null);
            onProgress('Waking the animals');
            await nextFrame();
            // the animals: herds near the places they really live, choughs
            // around the restaurants and stations up high
            const grid = resort.terrain;
            const forestAt = (x: number, z: number) => {
                const c = Math.round((x - grid.minX) / grid.spacing), r = Math.round((z - grid.minZ) / grid.spacing);
                return c < 0 || r < 0 || c >= grid.columns || r >= grid.rows ? 0 : forest.density[r * grid.columns + c];
            };
            // (on a powder day: skiers in the fresh snow between the pistes)
            later.push(() => { freeriders = new Freeriders(ground, skiers, forestAt); });
            later.push((function* () {
                const animals = new Wildlife(ground, macro, forestAt, [
                    ...restaurants.list.map(r => ({ name: r.name, x: r.x, z: r.z })),
                    ...resort.stations.map(st => ({ name: st.name, x: st.point[0], z: st.point[1] }))
                ]);
                yield* animals.settle;
                wildlife = animals;
                // the photo book: the animals, the peaks, the famous views
                setPhotoSubjects(photoSubjects(ground, wildlife));
            })());
            tours = new SkiTours(ground);
            border = new ResortBorder(ground);
            onProgress('Starting the snow groomers');
            await nextFrame();
            snowcats = new Snowcats(ground, macro, skiers.pisteLines);
            groomedDay = groomingDay();
            // the snow changes through the day (corduroy, ice, slush...)
            enableSnowConditions(true, 0);
            sounds = new WorldSounds({
                stations: () => lifts.stationSounds(),
                snowcat: (x, z) => snowcats.nearest(x, z),
                church: church ? { ...church, y: ground.surfaceHeight(church.x, church.z) } : null,
                restaurants: restaurants.list.map(r => {
                    const y = ground.surfaceHeight(r.x, r.z);
                    return { x: r.x, y, z: r.z, mountain: y > 1800 };
                })
            });
            // (the rest: one every few frames once the game is showing)
            // (a step-by-step job, like the streets' meshes, gets a few
            // milliseconds each frame until it's done)
            // Things made the first time they're near you: made now, one by one,
            // while the start screen is up, not all at once as you press START
            const atStart = () => new pc.Vec3(player.x, player.y + 2, player.z);
            const readyToStart = (function* () {
                if (performance.now() - pausedAt > 250) return;         // (skiing already)
                for (let i = 0; terraces && i < 8 && !terraces.ready(atStart()); i++) { terraces.update(5, atStart()); yield; }
                skiJump?.placeFans(); yield;
                people.update(0, atStart()); yield;
                traffic.update(0, atStart());
            })();
            later.unshift(terraceJob, readyToStart);      // (first of all: START may be pressed any moment)
            // (behind the start screen the view comes first: the mountains'
            // squares and these at once were too much for one frame)
            const viewFirstUntil = performance.now() + 12000;
            const buildNext = () => {
                const job = later[0];
                if (!job) return;
                const waiting = performance.now() - pausedAt < 250;
                if (waiting && job !== terraceJob && job !== readyToStart && terrain.busy && performance.now() < viewFirstUntil) { window.setTimeout(buildNext, 60); return; }
                try {
                    if (typeof job === 'function') { later.shift(); job(); }
                    else {
                        const until = performance.now() + (waiting ? 4 : 8);
                        let done = false;
                        while (!done && performance.now() < until) done = !!job.next().done;
                        if (done) later.shift();
                    }
                } catch (error) {
                    later.shift();
                    console.error('ALPINE: building later failed', error);
                }
                window.setTimeout(buildNext, typeof later[0] === 'function' ? 60 : 16);
            };
            window.setTimeout(buildNext, 400);
        },

        whilePaused() {
            pausedAt = performance.now();
            lifts.show(cameraEntity.getPosition());
            terrain.update(cameraEntity.getPosition(), true);
            crevasses.update(0, cameraEntity.getPosition());     // (the terrain's shader needs their places)
            forest.update(cameraEntity.getPosition());
            markers.update(cameraEntity.getPosition());
            streetLife.update(1 / 30, cameraEntity.getPosition());   // (the menu's scenery: people at the cafés)
        },

        // (the lifts run first: they move you while you ride them)
        beforePlayer(dt, input) {
            // the time of day: the sun, the sky and the mountains' shadows
            // (the weather first: after a skip ahead the sky shows the new one at once)
            if (updateWeatherCycle()) { resetSkiTracks(); freeriders?.clearTracks(); }
            climb?.beforePlayer(input);
            rescue.beforePlayer(input);
            // (before the lifts and the trains: on a sled, E is the sled's)
            sledRuns.update(input);
            // (out on a frozen lake, E is the ice fishing's)
            fishing.update(dt, input);
            daylight.update(dt);
            lifts.update(dt, input, cameraEntity.getPosition());
            railways.update(dt, input, cameraEntity.getPosition());
            carpets.update(dt, input);
            terrain.update(cameraEntity.getPosition());
            crevasses.update(dt, cameraEntity.getPosition());
            forest.update(cameraEntity.getPosition());
            markers.update(cameraEntity.getPosition());
            updateLampLights(dt, cameraEntity.getPosition());
            snowcats.update(dt, cameraEntity.getPosition());
            terraces?.update(dt, cameraEntity.getPosition());
            paragliders?.update(dt, cameraEntity.getPosition());
            snowmobiles?.update(dt, cameraEntity.getPosition());
            freeriders?.update(dt, cameraEntity.getPosition());
            // a new morning: the pistes were groomed in the night, the
            // old tracks are gone (fresh corduroy)
            const day = clockHeld() ? groomedDay : groomingDay();
            if (day !== groomedDay) {
                groomedDay = day;
                resetSkiTracks();
                snowcats.lanes.clear();
                // (the patrol opens the closed pistes again)
                jobs.openPistes();
                // a snowy night: a powder day
                const cm = takeOvernightSnow();
                if (cm >= 10) showTrick(`POWDER DAY! ${Math.round(cm)} CM OF FRESH SNOW · AVALANCHE DANGER ${dangerLabel().toUpperCase()}`, 5);
            }
        },

        // (after the player has moved, so a hit is checked where you are now)
        afterPlayer(dt) {
            // the sounds around you: lifts, groomers, bells, restaurants
            sounds.update(dt, cameraEntity);
            // (your race's piste is closed to everyone else)
            // (and the pistes the ski patrol has closed)
            // (a race or the mogul contest: the rest of the mountain waits)
            const racing = races.active || !!mogulContest?.active || !!slopestyle?.active || training.active;
            skiers.setClosed(races.active || jobs.anyClosed
                ? (x, z) => (races.active && races.onClosedCourse(x, z)) || jobs.closedAt(x, z)
                : null);
            // (busy by day, empty at night)
            const busy = slopeCrowd();
            skiers.setTimeOfDay(busy.crowd, busy.classes);
            skiers.update(dt);
            queues.update(dt);
            jobs.update(dt, racing);
            // (someone needing a hand: not during a race, a job or a rescue;
            // starting one of those ends helping them)
            const tied = racing || jobs.busy || rescue.active;
            if (tied && encounters.busy) encounters.clear();
            encounters.update(dt, tied);
            heli.update(dt, racing);
            avalanche.update(dt, racing);
            rescue.update(dt, racing);
            races.update(dt);
            mogulContest?.update(dt, races.active || !!slopestyle?.active);
            slopestyle?.update(dt, races.active || !!mogulContest?.active);
            training.update(dt, races.active || !!mogulContest?.active || !!slopestyle?.active || jobs.busy || rescue.active);
            skiJump?.update(dt, racing);
            nightSky.update(daylight.night, cameraEntity.getPosition());
            shops.update(racing || rescue.guiding);
            restaurants.update(racing || rescue.guiding || properties.atOwnDoor());
            climb?.update(dt, racing);
            wildlife?.update(dt, cameraEntity);
            windowDetails.update(dt, cameraEntity.getPosition());
            tours.update(racing || rescue.guiding);
            border.update(dt);
            properties.update(dt, racing);
            palace?.update(dt, racing);
            iglu.update(dt, racing);
            people.update(dt, cameraEntity.getPosition());
            streetLife.update(dt, cameraEntity.getPosition());
            // (your taxi first: it tells the traffic where your taxi goes)
            taxis.update(dt, racing);
            challenges.update(dt, racing);
            traffic.update(dt, cameraEntity.getPosition());
            pin.update(dt, racing || player.skiJumper);
            miniMap.update(dt);
        },

        // The street you're on (shown instead of OFF-PISTE in the village)
        // (and between the houses, the village's name)
        placeAt: (x, z) => (palace?.isInside ? 'Glacier Palace · 15 m under the ice' : iglu?.isInside ? 'Iglu-Dorf · 2,727 m' : '') || streets.nameAt(x, z) || (streets.index.nearest(x, z, 30) ? `${villageName} village` : ''),

        startRunOfTheDay: () => races.startRunOfTheDay(),
        // A friend's challenge link: straight to its start
        startChallenge: c => {
            if (c.kind === 'race') return races.acceptChallenge(c);
            if (c.kind === 'trap' || c.kind === 'jump') return challenges.acceptChallenge(c);
            return skiJump ? skiJump.acceptChallenge(c) : false;
        },

        mapOpen: () => map.isOpen(),
        updateMap: dt => map.update(dt),
        // Real heights are already metres above sea level
        altitudeOffset: 0,

        get devHelpers() {
            return { mogulContest, slopestyle, training, skiJump, nightSky, daylight, sounds, snowcats, ground, terrain, forest, skiers, queues, lifts, railways, carpets, miniMap, pin, village, streets, people, traffic, taxis, heli, avalanche, parks, sledRuns, fishing, palace, iglu, crevasses, restaurants, climb, wildlife, tours, rescue, border, jobs, encounters, terraces, streetLife, challenges, paragliders, snowmobiles, freeriders, races, shops, properties, map, noSnowAt, pisteAt, surfaceHeight: (x: number, z: number) => ground.surfaceHeight(x, z) };
        }
    };
}

// The village's streets and the ground round its houses are trodden
// snow, not deep powder
function markVillageSnow(ground: ResortGround, village: VillageData) {
    const kinds = new Set(['pedestrian', 'living_street', 'residential', 'unclassified', 'tertiary', 'service', 'footway', 'steps']);
    for (const street of village.streets) {
        if (!kinds.has(street.kind) || !nearHouses(ground, street.points)) continue;
        ground.markVillage(street.points, street.width / 2 + 6);
    }
    for (const building of ground.resort.buildings) {
        if (building.outline.length < 3) continue;
        let x = 0, z = 0;
        for (const p of building.outline) { x += p[0]; z += p[1]; }
        ground.markVillage([[x / building.outline.length, z / building.outline.length]], 14);
    }
}

// Streets among houses (not hiking paths far out on the mountain)
let houseCells: Set<string> | null = null;
function nearHouses(ground: ResortGround, points: Point[]): boolean {
    if (!houseCells) {
        houseCells = new Set();
        for (const b of ground.resort.buildings) {
            const [x, z] = b.outline[0];
            for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) houseCells.add(`${Math.floor(x / 40) + dx},${Math.floor(z / 40) + dz}`);
        }
    }
    let near = 0;
    for (const [x, z] of points) if (houseCells.has(`${Math.floor(x / 40)},${Math.floor(z / 40)}`)) near++;
    return near >= points.length * 0.5;
}

// The station square: between the village's railway station and the
// Gornergrat railway's station opposite, at a spot clear of houses
function stationSquare(stops: { name: string; point: Point }[]): Point | null {
    const main = stops.find(s => /^zermatt$/i.test(s.name.trim()));
    if (!main) return null;
    const other = stops.find(s => s !== main && /zermatt/i.test(s.name) && Math.hypot(s.point[0] - main.point[0], s.point[1] - main.point[1]) < 250);
    const [x0, z0] = other ? [(main.point[0] + other.point[0]) / 2, (main.point[1] + other.point[1]) / 2] : main.point;
    for (let r = 0; r < 60; r += 2) {
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
            const x = x0 + Math.cos(a) * r, z = z0 + Math.sin(a) * r;
            if (!findTreeCollision(x, z, 6)) return [x, z];
        }
    }
    return null;
}

// Lets the loading screen update before a long job
// Loose lumps of snow (thrown up in a fall), lit like the slope they lie on
function looseSnow(macro: Parameters<typeof applyMountainLight>[1]): pc.StandardMaterial {
    const material = new pc.StandardMaterial();
    material.useMetalness = true;
    material.metalness = 0;
    material.gloss = 0.3;
    applyMountainLight(material, macro);
    return material;
}

function nextFrame(): Promise<void> {
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

// Turns the sun light to shine from a direction (it shines down its own -Y)
function pointSun([x, y, z]: [number, number, number]) {
    const to = new pc.Vec3(x, Math.max(y, 0.02), z).normalize();
    const axis = new pc.Vec3(to.z, 0, -to.x);
    const length = axis.length();
    const q = new pc.Quat();
    if (length > 1e-6) q.setFromAxisAngle(axis.mulScalar(1 / length), Math.acos(to.y) * 180 / Math.PI);
    sun.setRotation(q);
}

// Which morning it is (a new one at 6:30, when the groomers are done)
function groomingDay(): number {
    return Math.floor((clockTotal() - (6 * 60 + 30)) / 1440);
}
