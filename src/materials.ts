import * as pc from 'playcanvas';
import { createCorduroyTextures, createPowderTextures, createFabricNormalMap, createGarmentFoldMap } from './snowTextures';

// --------------------------------------------------
// MATERIALS
// All colours and surfaces used in the game.
// --------------------------------------------------

export function makeMaterial(
    color: pc.Color,
    shininess: number = 30
): pc.StandardMaterial {
    const material = new pc.StandardMaterial();

    // Physically based: non-metal surfaces reflect a little light like
    // real ones do (more at grazing angles), `shininess` 0-100 sets how
    // smooth (sharp reflections) or rough (blurry) the surface is
    material.useMetalness = true;
    material.metalness = 0;
    material.diffuse = color;
    material.gloss = shininess / 100;

    material.update();

    return material;
}

// Groomed piste snow ("corduroy"). Vertex colours tint steep areas as rock.
const corduroy = createCorduroyTextures();
export const snowMaterial = makeMaterial(new pc.Color(1, 1, 1), 18);
snowMaterial.diffuseMap = corduroy.color;
snowMaterial.normalMap = corduroy.normal;
snowMaterial.bumpiness = 1;
snowMaterial.glossMap = corduroy.gloss;       // matte snow with sparkling crystals
snowMaterial.gloss = 1;
snowMaterial.diffuseVertexColor = true;
snowMaterial.update();

// Untouched powder: the natural mountain and the area beside the piste
const powder = createPowderTextures();
export const mountainMaterial = makeMaterial(new pc.Color(1, 1, 1), 12);
mountainMaterial.diffuseMap = powder.color;
mountainMaterial.normalMap = powder.normal;
mountainMaterial.bumpiness = 0.8;
mountainMaterial.glossMap = powder.gloss;
mountainMaterial.gloss = 1;
mountainMaterial.diffuseVertexColor = true;
mountainMaterial.update();
// (for the resort's ground: the colour with the sparkle in its alpha)
export const powderColorSparkle = powder.colorSparkle!;

// Trees and poles: colours come from the model's vertex colours
export const vertexColorMaterial = makeMaterial(new pc.Color(1, 1, 1), 10);
vertexColorMaterial.diffuseVertexColor = true;
vertexColorMaterial.update();

// Ski tracks: not a colour of their own but shading laid over the snow
// (see effects/skiTracks.ts). The colour is multiplied onto what is
// already drawn, doubled: a vertex colour of 0.5 leaves the snow as it
// is, darker shades it (a wall in the shade), lighter brightens it (a
// wall turned to the sun). Unlit and without haze: it only changes how
// bright the snow underneath already is.
export const trackMaterial = new pc.StandardMaterial();
trackMaterial.useLighting = false;
trackMaterial.useSkybox = false;
trackMaterial.useFog = false;
trackMaterial.diffuse = new pc.Color(0, 0, 0);
trackMaterial.emissive = new pc.Color(1, 1, 1);
trackMaterial.emissiveVertexColor = true;
trackMaterial.emissiveVertexColorChannel = 'rgb';
trackMaterial.blendType = pc.BLEND_MULTIPLICATIVE2X;
trackMaterial.depthWrite = false;
trackMaterial.cull = pc.CULLFACE_NONE;   // visible whichever way the ribbon faces
trackMaterial.update();


// Chairlift
// Towers, stations and chairs: colours come from the model's vertex colours
export const liftMaterial = makeMaterial(new pc.Color(1, 1, 1), 45);
liftMaterial.diffuseVertexColor = true;
liftMaterial.specular = new pc.Color(0.3, 0.3, 0.3);
liftMaterial.update();

// The steel rope: dark, slightly shiny
export const ropeMaterial = makeMaterial(new pc.Color(0.16, 0.17, 0.19), 70);
ropeMaterial.specular = new pc.Color(0.5, 0.5, 0.5);
ropeMaterial.update();

// Skier (the outfit colours can be changed in the pause menu)
export const jacketMaterial = makeMaterial(new pc.Color(0.85, 0.12, 0.06), 20);
export const pantsMaterial = makeMaterial(new pc.Color(0.08, 0.12, 0.19), 15);
export const helmetMaterial = makeMaterial(new pc.Color(0.08, 0.12, 0.16), 70);
export const goggleMaterial = makeMaterial(new pc.Color(0.05, 0.35, 0.55), 90);
export const skiMaterial = makeMaterial(new pc.Color(0.95, 0.72, 0.08), 60);
export const gloveMaterial = makeMaterial(new pc.Color(0.08, 0.08, 0.08), 12);
export const poleMaterial = makeMaterial(new pc.Color(0.54, 0.56, 0.59), 80);

// --- Make every surface behave like its real material ---
// Fabric: big folds + fine weave, and "sheen": the soft glow that woven
// fabric gets when light skims across it
const weave = createFabricNormalMap();
const folds = createGarmentFoldMap();

function fabricFinish(material: pc.StandardMaterial, gloss: number, sheen: number, foldDepth = 0.4) {
    material.normalMap = folds;
    material.normalMapTiling = new pc.Vec2(1.25, 1.25);    // soft wrinkles, ~80 cm pattern
    material.bumpiness = foldDepth;
    material.normalDetailMap = weave;
    material.normalDetailMapTiling = new pc.Vec2(16, 16);  // the weave is fine
    material.normalDetailMapBumpiness = 0.45;
    material.gloss = gloss;
    material.useSheen = true;
    material.sheen = new pc.Color(sheen, sheen, sheen);
    material.sheenGloss = 0.35;
    material.update();
}

// Hard plastic with a glossy clear coat (helmet shell, ski top sheet, boots)
function coatedFinish(material: pc.StandardMaterial, gloss: number, coat: number) {
    material.gloss = gloss;
    material.clearCoat = coat;
    material.clearCoatGloss = 0.92;
    material.update();
}

// Bare metal reflects its surroundings, tinted by its own colour
function metalFinish(material: pc.StandardMaterial, gloss: number, metalness = 1) {
    material.metalness = metalness;
    material.gloss = gloss;
    material.update();
}

fabricFinish(jacketMaterial, 0.32, 0.22);   // nylon shell: a little shiny
fabricFinish(pantsMaterial, 0.22, 0.14, 0.3); // softshell: more matte, fewer folds
fabricFinish(gloveMaterial, 0.3, 0.12);
coatedFinish(helmetMaterial, 0.5, 0.7);
metalFinish(goggleMaterial, 0.96, 0.85);    // mirrored lens: reflects the sky
metalFinish(poleMaterial, 0.78);            // aluminium

// Skis: vertex colours add the dark base and edges; the top sheet's
// design is a picture (skiDesign.ts sets it)
skiMaterial.diffuseVertexColor = true;
coatedFinish(skiMaterial, 0.55, 1);
// (the skis carried on your shoulder: just the design's main colour)
export const carriedSkiMaterial = makeMaterial(new pc.Color(0.95, 0.72, 0.08), 60);
coatedFinish(carriedSkiMaterial, 0.55, 1);

// Skier details that don't change with the outfit
export const detailMaterial = makeMaterial(new pc.Color(0.06, 0.06, 0.07), 25);   // goggle frame, strap, grips
export const skinMaterial = makeMaterial(new pc.Color(0.86, 0.66, 0.54), 10);
export const bootMaterial = makeMaterial(new pc.Color(0.13, 0.14, 0.16), 65);
export const metalMaterial = makeMaterial(new pc.Color(0.62, 0.64, 0.68), 75);    // bindings, buckles
metalFinish(metalMaterial, 0.72);
coatedFinish(bootMaterial, 0.7, 0.5);

// Neck gaiter pulled up over the chin (most skiers wear one)
export const gaiterMaterial = makeMaterial(new pc.Color(0.11, 0.11, 0.12), 20);
fabricFinish(gaiterMaterial, 0.18, 0.1);
