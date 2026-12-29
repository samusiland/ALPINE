import * as pc from 'playcanvas';
import { snowMaterial, powderColorSparkle } from '../materials';
import { createWindSnowNormalMap } from '../snowTextures';
import type { MacroMaps } from './macroMaps.ts';
import type { RockTextures } from './rockTexture.ts';

// --------------------------------------------------
// ONE MATERIAL FOR THE WHOLE MOUNTAIN
//
// A real resort's ground is one big surface where groomed pistes,
// untouched powder and bare rock meet. Each point of the terrain says how
// groomed it is (the alpha of its vertex colour, 0..1) and this material
// mixes:
//   - groomed "corduroy" (texture coordinates set 1: follows the piste,
//     one tile = one 4 m groomer pass)
//   - powder (texture coordinates set 0: 8 m tiles laid on the map)
//   - rock and the shape of the ground from the mountain-wide "macro
//     maps" (see macroMaps.ts), so distant mountains stay sharp
// The vertex colour's red/green/blue can also tint rock (the backdrop).
// Its blue, less than full, marks a frozen lake (resortGround.ts lakeIce):
// level snow on the ice, swept bare by the wind in patches.
//
// This swaps four small pieces of PlayCanvas' standard shader ("chunks"):
// the colour and the bumps (mixing several textures instead of one),
// the sky light (hollows get less) and the sunlight (mountain shadows).
// --------------------------------------------------

// Uniforms and values shared by the pieces below (getAlbedo runs first,
// so getNormal and getAO can use what it worked out)
const SHARED = `
uniform sampler2D macroNormalMap;
uniform sampler2D macroRockMap;
uniform vec4 macroArea;
uniform float macroStrength;
uniform sampler2D rockColorMap;
uniform sampler2D rockNormalMap;

float tRock;            // how much bare rock shows here, 0..1
float tDistance;        // metres from the camera
float tCorduroy;        // how visible the corduroy ridges can be (0 where they'd flicker)
float tLake;            // on a frozen lake, 0..1 (vertex blue)
float tSteep;           // a steep face (about 40° and up), 0..1: there the maps laid on from above smear
uniform sampler2D groomMap;     // where tonight's snowcats have been, round the camera (groomMap.ts)
uniform vec4 groomArea;
uniform float pisteWear;        // how skied-off the pistes are today, 0..1 (snowConditions.ts)
float tWear;            // how skied-off the piste is here, 0..1
float tScrape;          // ...scraped hard and shiny where everyone turns
float tMogul;           // on a mogul run, 0..1 (vertex red, less = more; resort terrain only)
vec2 tWearSlope;        // the ski tracks' bumps: the height's slope along world x and z

// The ski tracks cut into a skied-off piste, as a height (0 untouched,
// -1 the bottom of a groove): a few layers of skiers' S-turns down the
// fall line, each skier two grooves (a pair of skis), going on for a
// while and stopping
float trackHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
float skiTracks(vec2 p, vec2 fall) {
    float along = dot(p, fall), across = dot(p, vec2(-fall.y, fall.x));
    float h = 0.0;
    for (int i = 0; i < 4; i++) {
        float fi = float(i);
        float spacing = 1.7 + fi * 0.85;
        float cell = floor(across / spacing);
        float r = trackHash(vec2(cell, fi * 13.0 + 1.0));
        float wave = 7.0 + r * 9.0 + fi * 2.0;
        float centre = (cell + 0.5) * spacing + (0.12 + 0.2 * r) * spacing * sin(along * 6.2832 / wave + r * 40.0);
        float on = trackHash(vec2(cell, floor(along / 31.0 + r * 7.0) + fi * 5.0));
        if (on < 0.42) continue;
        float d = across - centre;
        float g = max(exp(-pow((d - 0.1) / 0.05, 2.0)), exp(-pow((d + 0.1) / 0.05, 2.0)));
        h -= g * (0.55 + 0.45 * on);
    }
    return h;
}
float tIce;             // ...and how much bare ice shows (the rest: snow on it)

// Smooth random numbers (for the lakes' swept patches and their cracks)
float lakeHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lakeNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(lakeHash(i), lakeHash(i + vec2(1.0, 0.0)), u.x), mix(lakeHash(i + vec2(0.0, 1.0)), lakeHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec3 tBlend;            // how much each of the three rock projections counts
vec3 tDx, tDy;          // how far the surface moves across one pixel, to the right and down (m)
float tGlint;           // an ice crystal here, turned just right to flash in the sun (0..1)

// The sparkle: snow is a heap of tiny ice crystals, and a few of them
// always face just the right way to mirror the sun. Crystals a few
// centimetres apart close by, bigger cells further off (each a pixel or
// so), fading out where even those would be too small to see
// (no sin() of a big number: GPUs lose all its precision, and the cells
// here are numbered in the hundred thousands)
float glintHash(vec2 p) {
    vec3 p3 = fract(vec3(mod(p, 4096.0).xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
void snowGlints() {
    tGlint = 0.0;
    vec2 p = vPositionW.xz;
    float nearFade = 1.0 - smoothstep(30.0, 45.0, tDistance);
    float farFade = smoothstep(30.0, 45.0, tDistance) * (1.0 - smoothstep(80.0, 120.0, tDistance));
    if (nearFade > 0.0) {
        vec2 cell = floor(p / 0.03);
        float h = glintHash(cell);
        if (h > 0.97) {
            tGlint = nearFade;
        }
    }
    if (farFade > 0.0) {
        vec2 cell = floor(p / 0.07 + 0.5);
        float h = glintHash(cell + 19.7);
        if (h > 0.98) {
            tGlint = max(tGlint, farFade);
        }
    }
}

// Rock is laid on from three sides ("triplanar"), so cliffs don't
// show a texture stretched down them. A side that hardly counts here
// isn't looked up at all (on flat snow that's two of the three: the
// terrain covers most of the screen, so every look-up saved is a lot of
// work saved). (A look-up that's skipped on some pixels can't tell how
// sharp to be by itself, so it's told: textureGrad, from tDx and tDy.)
const float SIDE_MIN = 0.003;
vec4 rockSide(sampler2D map, vec2 p, vec2 dx, vec2 dy) {
    return textureGrad(map, p, dx, dy);
}
vec4 rockSample(sampler2D map, float scale) {
    vec3 p = vPositionW * scale, dx = tDx * scale, dy = tDy * scale;
    vec4 sum = vec4(0.0);
    float weight = 0.0;
    if (tBlend.x > SIDE_MIN) { sum += rockSide(map, p.zy, dx.zy, dy.zy) * tBlend.x; weight += tBlend.x; }
    if (tBlend.y > SIDE_MIN) { sum += rockSide(map, p.xz, dx.xz, dy.xz) * tBlend.y; weight += tBlend.y; }
    if (tBlend.z > SIDE_MIN) { sum += rockSide(map, p.xy, dx.xy, dy.xy) * tBlend.z; weight += tBlend.z; }
    return sum / max(weight, 1e-4);
}
`;

const ALBEDO = `
uniform vec3 material_diffuse;
${SHARED}
void getAlbedo() {
    tDistance = distance(vPositionW, view_position);
    vec3 n = normalize(vNormalW);
    // (which side the rock is laid on from goes by the way the surface
    // really faces here: the smoothed normal at the foot of a cliff is
    // half the flat ground below, so the rock was laid on from above and
    // hung down the cliff in long smeared curtains)
    tDx = dFdx(vPositionW);
    tDy = dFdy(vPositionW);
    vec3 facing = normalize(cross(tDx, tDy));
    vec3 side = abs(n).y < abs(facing).y ? facing : n;
    tBlend = pow(abs(side), vec3(4.0));
    tBlend /= dot(tBlend, vec3(1.0));
    // The mountain-wide maps are laid on from above, a pixel every 10 m
    // of the map: on a cliff that one pixel covers 30-50 m of the face,
    // smeared down it in streaks. So on steep faces what they'd say is
    // worked out from the face as drawn instead (see below)
    tSteep = smoothstep(0.8, 0.55, abs(side.y)) * macroStrength;
    snowGlints();

    vec3 groomed = {STD_DIFFUSE_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSE_TEXTURE_NAME}, {STD_DIFFUSE_TEXTURE_UV}, {STD_TEXTURE_BIAS})).{STD_DIFFUSE_TEXTURE_CHANNEL};
    vec3 powder = {STD_DIFFUSEDETAIL_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSEDETAIL_TEXTURE_NAME}, {STD_DIFFUSEDETAIL_TEXTURE_UV}, {STD_TEXTURE_BIAS})).{STD_DIFFUSEDETAIL_TEXTURE_CHANNEL};
    // The corduroy ridges are ~3 cm apart (128 per 4 m pass): where more
    // than about one ridge falls in a pixel they'd show false patterns,
    // so they fade into plain groomed snow there
    float ridgesPerPixel = length(fwidth({STD_DIFFUSE_TEXTURE_UV})) * 128.0;
    tCorduroy = 1.0 - smoothstep(0.2, 0.55, ridgesPerPixel);
    groomed = mix(vec3(0.905, 0.93, 0.965), groomed, tCorduroy);
    // The groomer's passes: each 4 m lane was pressed a little
    // differently, so from a distance a piste shows faint stripes
    // running down it (they fade out far away, where they'd flicker)
    vec2 laneUv = {STD_DIFFUSE_TEXTURE_UV};
    float laneShade = fract(sin(floor(laneUv.x) * 12.9898) * 43758.5453) - 0.5;
    float laneSize = fwidth(laneUv.x);
    groomed *= 1.0 + laneShade * 0.055 * (1.0 - smoothstep(0.08, 0.35, laneSize));
    // Skied off as the day goes on: the corduroy worn away, ski tracks
    // cut in, scraped hard and grey-blue in patches where everyone turns
    // on the steeper parts. Behind tonight's snowcats it's fresh again
    vec2 gUv = (vPositionW.xz - groomArea.xy) * groomArea.zw;
    float freshLane = (gUv.x > 0.0 && gUv.y > 0.0 && gUv.x < 1.0 && gUv.y < 1.0) ? texture2D(groomMap, gUv).r : 0.0;
    tMogul = macroStrength > 0.5 ? 1.0 - vVertexColor.r : 0.0;
    tWear = max(pisteWear * (1.0 - freshLane), tMogul) * vVertexColor.a;
    tWearSlope = vec2(0.0);
    tScrape = 0.0;
    if (tWear > 0.002) {
        // (down the fall line: from the smooth 10 m map, not the ground's
        // triangles, whose every edge would bend the tracks)
        vec2 fall = texture2D(macroNormalMap, (vPositionW.xz - macroArea.xy) * macroArea.zw).xz * 2.0 - 1.0;
        float fallLength = length(fall);
        fall = fallLength > 0.03 ? fall / fallLength : vec2(0.0, 1.0);
        tScrape = tWear * smoothstep(0.04, 0.13, 1.0 - n.y) * smoothstep(0.42, 0.72, lakeNoise(vPositionW.xz / 11.0));
        // (the grooves are a few centimetres wide: only close by, where
        // a pixel is smaller than one)
        float pixel = length(fwidth(vPositionW.xz));
        float tracksNear = (1.0 - smoothstep(0.012, 0.05, pixel)) * tWear;
        float groove = 0.0;
        if (tracksNear > 0.002) {
            vec2 tp = vPositionW.xz;
            float h0 = skiTracks(tp, fall);
            float hx = skiTracks(tp + vec2(0.02, 0.0), fall);
            float hz = skiTracks(tp + vec2(0.0, 0.02), fall);
            tWearSlope = vec2(hx - h0, hz - h0) / 0.02 * 0.005 * tracksNear;
            groove = -h0 * tracksNear;
        }
        groomed = mix(groomed, vec3(0.885, 0.905, 0.94), tWear * 0.8);
        groomed *= 1.0 - 0.025 * min(groove, 1.0);
        groomed = mix(groomed, vec3(0.78, 0.83, 0.9), tScrape * 0.55);
    }
    tCorduroy *= (1.0 - 0.9 * tWear) * (1.0 - tMogul);
    vec3 snow = mix(powder, groomed, vVertexColor.a);
    // Close up, the snow's grain: the same pattern, small (the main one
    // repeats every 8 m, far too big to show anything at your feet)
    float grainNear = 1.0 - smoothstep(8.0, 45.0, tDistance);
    float grain = {STD_DIFFUSEDETAIL_TEXTURE_DECODE}(texture2D({STD_DIFFUSEDETAIL_TEXTURE_NAME}, vPositionW.xz / 0.85)).g;
    float grainFine = {STD_DIFFUSEDETAIL_TEXTURE_DECODE}(texture2D({STD_DIFFUSEDETAIL_TEXTURE_NAME}, vPositionW.zx / 0.23 + 0.5)).g;
    snow *= 1.0 + ((grain - 0.5) * 0.12 + (grainFine - 0.5) * 0.08) * grainNear;

    // Where rock shows: the mountain-wide map says roughly where; the
    // rock's own bumps make the edge crisp and natural (snow fills the
    // hollows first and the knobs stick out)
    vec4 macro = texture2D(macroRockMap, (vPositionW.xz - macroArea.xy) * macroArea.zw);
    vec4 rockFar = rockSample(rockColorMap, 1.0 / 53.0);
    vec4 rockVast = rockSample(rockColorMap, 1.0 / 290.0);
    // Snow is never one even white: wind-packed and sun-crusted patches,
    // a little greyer or brighter, over tens of metres
    snow *= 1.0 + (rockFar.a - 0.5) * 0.06 + (rockVast.a - 0.5) * 0.07;
    snow = mix(snow, snow * vec3(0.96, 0.98, 1.02), smoothstep(0.55, 0.75, rockFar.a) * (1.0 - vVertexColor.a));

    // A frozen lake: wind-packed snow on the ice, swept clear in long
    // patches (the wind's way, down the valley) where the ice shows:
    // dark blue-green, with pale cracks and frozen-in bubbles, the snow
    // thin and grey-blue at the patches' edges
    tLake = 1.0 - vVertexColor.b;
    tIce = 0.0;
    if (tLake > 0.002) {
        vec2 lp = vPositionW.xz;
        vec2 wind = vec2(lp.x * 0.8 + lp.y * 0.6, lp.y * 0.8 - lp.x * 0.6) * vec2(1.0, 2.6);
        float sweep = lakeNoise(wind / 90.0) * 0.55 + lakeNoise(wind / 31.0 + 7.3) * 0.3 + lakeNoise(lp / 7.0 + 3.1) * 0.15;
        float sw = fwidth(sweep) + 0.01;
        float inner = smoothstep(0.35, 1.0, tLake);
        tIce = smoothstep(0.6 - sw, 0.6 + sw, sweep) * inner;
        float thin = smoothstep(0.48, 0.6, sweep) * inner;
        // the ice: dark where it's clear and deep, lighter where milky
        float milky = lakeNoise(lp / 13.0 + 1.7) * 0.6 + lakeNoise(lp / 3.1) * 0.4;
        vec3 ice = mix(vec3(0.045, 0.085, 0.1), vec3(0.2, 0.28, 0.32), milky);
        // cracks: thin pale lines, wandering
        float c = lakeNoise(lp / 11.0 + 5.0) * 0.7 + lakeNoise(lp / 3.7) * 0.3;
        // (hairline: a fixed fraction of a pixel's worth wide, so they never
        // thicken into drawn lines; only close by, fading as they get small)
        float cw = fwidth(c) * 0.6;
        float crack = (1.0 - smoothstep(0.0, cw, abs(c - 0.5))) * smoothstep(0.004, 0.0015, cw);
        ice = mix(ice, vec3(0.5, 0.58, 0.62), crack * 0.45 * (1.0 - smoothstep(15.0, 70.0, tDistance)));
        // (frozen-in bubbles: tiny pale specks close by)
        ice += vec3(0.18, 0.2, 0.21) * step(0.985, lakeHash(floor(lp / 0.09))) * (1.0 - smoothstep(4.0, 15.0, tDistance));
        vec3 onLake = mix(snow * vec3(0.985, 0.995, 1.01), snow * vec3(0.8, 0.86, 0.92), thin);
        snow = mix(snow, mix(onLake, ice, tIce), tLake);
    }
    // (the backdrop has no rock map: there, less red = more rock)
    float rockAmount = mix(1.0 - vVertexColor.r, macro.r, macroStrength);
    // (steep faces: rock where snow can't stick, from the slope itself, as
    // macroMaps.ts works it out; the rock's own three-sided pattern breaks
    // its edge up, so nothing runs down the face)
    float slopeRock = smoothstep(0.0, 1.0, (0.73 + (rockVast.a - 0.5) * 0.16 - n.y) / 0.12);
    rockAmount = mix(rockAmount, slopeRock, tSteep);
    // (the close-up rock only where rock can show at all: with none here,
    // it can't push any up either)
    vec4 rockNear = vec4(0.5);
    if (rockAmount > 0.0005) rockNear = rockSample(rockColorMap, 1.0 / 9.0);
    float rockHeight = rockNear.a * 0.12 + rockFar.a * 0.5 + rockVast.a * 0.38;
    float edge = mix(0.04, 0.22, smoothstep(200.0, 5000.0, tDistance));
    tRock = smoothstep(0.5 - edge, 0.5 + edge, rockAmount + (rockHeight - 0.5) * 1.3 * smoothstep(0.0, 0.25, rockAmount)) * (1.0 - vVertexColor.a) * (1.0 - tLake);

    // Rock colour: the texture (stored brighter, squared back to real
    // values), weathered darker in places and on the sheerest cliffs
    // (high faces seen from far away: the smaller patterns would only
    // be a speckle there, so they even out and the big shapes show)
    float faceFar = smoothstep(1800.0, 5500.0, tDistance) * smoothstep(2900.0, 3300.0, vPositionW.y);
    float farA = mix(rockFar.a, 0.5, faceFar), vastA = mix(rockVast.a, 0.5, faceFar * 0.7);
    vec3 rockColor = rockNear.rgb * (0.7 + 0.6 * farA) * (0.6 + 0.8 * vastA);
    rockColor *= rockColor * 0.6;
    // (darker and lighter rock over tens of metres: on steep faces from the
    // rock's own pattern, the map's would hang down the face in curtains)
    float darkRock = mix(macro.g, smoothstep(0.3, 0.75, rockVast.a * 0.7 + rockFar.a * 0.3), tSteep);
    rockColor *= mix(1.0, 0.55, darkRock * macroStrength);
    rockColor *= mix(1.0, 0.65, smoothstep(0.55, 0.15, n.y));
    // high up (the Matterhorn's gneiss) the rock is a warm brown-grey
    rockColor *= mix(vec3(1.0), vec3(1.06, 0.97, 0.86) * 0.85, smoothstep(3000.0, 3600.0, vPositionW.y));

    // Snow dusting: on rock that isn't too steep, snow lies in the
    // cracks and on the ledges (the low spots of the rock's bumps)
    float ledge = smoothstep(0.35, 0.8, n.y);
    float dusting = ledge * smoothstep(0.62, 0.3, farA * 0.6 + vastA * 0.4 + (1.0 - ledge) * 0.25);
    rockColor = mix(rockColor, snow * 0.92, dusting * 0.85);

    // High, steep faces (the Matterhorn's above all): the rock is in
    // layers, and snow clings in thin bands along every ledge, with
    // streaks running down the gullies. (Far away, where a band would
    // be thinner than a pixel, it becomes an even grey-white mix)
    float steepRock = smoothstep(0.8, 0.4, n.y) * smoothstep(0.08, 0.3, n.y) * smoothstep(2500.0, 3100.0, vPositionW.y);
    // (not evenly spaced: the layers' thickness wanders, each ledge holds
    // its own amount of snow, some none, and each breaks off and starts
    // again along its length)
    float strata = (vPositionW.y + vPositionW.x * 0.06 - vPositionW.z * 0.03) / 26.0 + rockVast.a * 1.7 + rockFar.a * 0.9;
    float bandWidth = fwidth(strata);
    float layer = floor(strata);
    float edgeAt = 0.74 + 0.22 * glintHash(vec2(layer, 3.7));
    float band = smoothstep(edgeAt - bandWidth, edgeAt + bandWidth, fract(strata));
    band *= step(0.25, glintHash(vec2(layer, 11.3)));
    band *= smoothstep(0.38, 0.58, rockFar.a * 0.7 + rockNear.a * 0.3 + glintHash(vec2(layer, 5.1)) * 0.25);
    band = mix(band, 0.08, smoothstep(0.1, 0.3, bandWidth));
    float gully = smoothstep(0.55, 0.75, rockVast.a) * 0.6;
    // (the Matterhorn's own carved gullies, from the vertex green: their
    // snow streaks are what shape the face from far away)
    float faceSnow = 1.0 - vVertexColor.g;
    gully = max(gully * (1.0 - smoothstep(0.0, 0.2, faceSnow) * 0.6), smoothstep(0.1, 0.75, faceSnow + (farA - 0.5) * 0.35));
    rockColor = mix(rockColor, snow * 0.88, clamp(band + gully * (1.0 - band), 0.0, 1.0) * steepRock * 0.85);

    dAlbedo = material_diffuse.rgb * mix(snow, rockColor, tRock);
    tGlint *= (1.0 - tRock) * (1.0 - tIce);

    // Snow on a forest floor lies in the trees' shade (close by, the
    // trees cast real shadows; further than those reach, it's darkened)
    dAlbedo *= 1.0 - 0.3 * macro.b * macroStrength * smoothstep(300.0, 600.0, tDistance);

    // Forest beyond where trees are drawn: dark conifers with snow
    // between them, in clumps
    float forest = macro.b * macroStrength * smoothstep(1900.0, 2600.0, tDistance);
    vec3 trees = vec3(0.028, 0.04, 0.032) * (0.7 + 0.6 * rockFar.a);
    dAlbedo = mix(dAlbedo, trees, forest * smoothstep(0.25, 0.6, forest + (rockFar.a - 0.5) * 0.4) * 0.85);
}
`;

const NORMAL = `
uniform float material_bumpiness;
uniform float material_normalDetailMapBumpiness;
void getNormal() {
    vec3 groomed = {STD_NORMAL_TEXTURE_DECODE}(texture2DBias({STD_NORMAL_TEXTURE_NAME}, {STD_NORMAL_TEXTURE_UV}, {STD_TEXTURE_BIAS}));
    vec3 powder = {STD_NORMALDETAIL_TEXTURE_DECODE}(texture2DBias({STD_NORMALDETAIL_TEXTURE_NAME}, {STD_NORMALDETAIL_TEXTURE_UV}, {STD_TEXTURE_BIAS}));
    // The corduroy lines are a few centimetres apart: further away than
    // a few tens of metres they blur into the snow (and would shimmer)
    float corduroy = material_bumpiness * tCorduroy;
    groomed = mix(vec3(0.0, 0.0, 1.0), groomed, corduroy);
    // (the snow's lumps also fade out at a distance, where they'd shimmer)
    powder = mix(vec3(0.0, 0.0, 1.0), powder, material_normalDetailMapBumpiness * (1.0 - smoothstep(40.0, 160.0, tDistance)));
    vec3 snowNormal = powder;
    // Gentle swells in the snow, metres across: the same pattern, much
    // bigger (otherwise, past where the small lumps fade, the snow is
    // perfectly smooth)
    vec3 swell = {STD_NORMALDETAIL_TEXTURE_DECODE}(texture2D({STD_NORMALDETAIL_TEXTURE_NAME}, {STD_NORMALDETAIL_TEXTURE_UV} * 0.13));
    float swellAmount = (1.0 - smoothstep(250.0, 900.0, tDistance)) * mix(0.6, 0.3, vVertexColor.a) * (1.0 - tLake * 0.8);
    // (close up: fine grain and little lumps, a few centimetres across)
    float grainNear = 1.0 - smoothstep(8.0, 45.0, tDistance);
    vec3 grainA = {STD_NORMALDETAIL_TEXTURE_DECODE}(texture2D({STD_NORMALDETAIL_TEXTURE_NAME}, vPositionW.xz / 1.3));
    vec3 grainB = {STD_NORMALDETAIL_TEXTURE_DECODE}(texture2D({STD_NORMALDETAIL_TEXTURE_NAME}, vPositionW.zx / 0.31 + 0.37));
    vec2 grain = (grainA.xy * 0.7 + grainB.xy * 0.45) * grainNear;
    vec3 detailed = normalize(dTBN * normalize(mix(snowNormal, groomed, vVertexColor.a) + vec3(swell.xy * swellAmount + grain, 0.0)));
    // (skied off: the ski tracks, and lumps of loose snow pushed about
    // (less where it's scraped hard))
    if (tWear > 0.002) {
        vec3 lumps = {STD_NORMALDETAIL_TEXTURE_DECODE}(texture2D({STD_NORMALDETAIL_TEXTURE_NAME}, vPositionW.xz / 2.3 + 0.21));
        float lumpsNear = 1.0 - smoothstep(25.0, 90.0, tDistance);
        vec2 slope = tWearSlope + lumps.xy * 0.07 * tWear * lumpsNear * (1.0 - 0.7 * tScrape);
        detailed = normalize(detailed - vec3(slope.x, 0.0, slope.y));
    }

    // The ground's shape: close by, the terrain's own points are fine
    // enough (and include the small bumps); further away the 10 m
    // macro normal map keeps every ridge and gully sharp
    // (on steep faces it's softened and counts for less: from above, its
    // pixels smear down a cliff in stripes of light and shade)
    vec3 macroNormal = normalize(texture2DBias(macroNormalMap, (vPositionW.xz - macroArea.xy) * macroArea.zw, 1.5 * tSteep).xyz * 2.0 - 1.0);
    float far = smoothstep(120.0, 350.0, tDistance) * macroStrength * (1.0 - 0.6 * tSteep);
    vec3 base = normalize(mix(dVertexNormalW, macroNormal, far));

    // the snow's little bumps, on top of the ground's shape
    vec3 snowN = normalize(base + (detailed - dVertexNormalW));
    // (bare ice: smooth as glass)
    snowN = normalize(mix(snowN, base, tIce));

    // Rock: the blocks' faces from the three sides ("whiteout" blend)
    // (only where there's rock, and only the sides that count: see rockSample)
    dNormalW = snowN;
    if (tRock > 0.001) {
        vec3 p = vPositionW / 9.0, pdx = tDx / 9.0, pdy = tDy / 9.0;
        // (and much bigger blocks on top, at another size and turned, so
        // the rock isn't one even pattern of same-sized plates)
        vec3 q = vPositionW / 37.0 + vec3(0.37, 0.11, 0.73), qdx = tDx / 37.0, qdy = tDy / 37.0;
        vec3 rockN = vec3(0.0);
        if (tBlend.x > SIDE_MIN) {
            vec3 nx = rockSide(rockNormalMap, p.zy, pdx.zy, pdy.zy).xyz * 2.0 - 1.0;
            nx.xy += (rockSide(rockNormalMap, q.yz, qdx.yz, qdy.yz).yx * 2.0 - 1.0) * 0.8;
            rockN += vec3(nx.xy + base.zy, abs(nx.z) * base.x).zyx * tBlend.x;
        }
        if (tBlend.y > SIDE_MIN) {
            vec3 ny = rockSide(rockNormalMap, p.xz, pdx.xz, pdy.xz).xyz * 2.0 - 1.0;
            ny.xy += (rockSide(rockNormalMap, q.zx, qdx.zx, qdy.zx).yx * 2.0 - 1.0) * 0.8;
            rockN += vec3(ny.xy + base.xz, abs(ny.z) * base.y).xzy * tBlend.y;
        }
        if (tBlend.z > SIDE_MIN) {
            vec3 nz = rockSide(rockNormalMap, p.xy, pdx.xy, pdy.xy).xyz * 2.0 - 1.0;
            nz.xy += (rockSide(rockNormalMap, q.yx, qdx.yx, qdy.yx).yx * 2.0 - 1.0) * 0.8;
            rockN += vec3(nz.xy + base.xy, abs(nz.z) * base.z) * tBlend.z;
        }
        rockN = normalize(rockN);
        // (the blocks' bumps fade out far away, where they'd only shimmer)
        rockN = normalize(mix(rockN, base, smoothstep(250.0, 1400.0, tDistance)));
        dNormalW = normalize(mix(snowN, rockN, tRock));
    }
}
`;

// Snow sparkles (glossy crystals); rock is matte
const GLOSS = `
void getGlossiness() {
    dGlossiness = texture2DBias({STD_DIFFUSEDETAIL_TEXTURE_NAME}, {STD_DIFFUSEDETAIL_TEXTURE_UV}, {STD_TEXTURE_BIAS}).a;
    // (close up: tiny ice crystals glinting in the sun, a few centimetres apart)
    float glint = texture2D({STD_DIFFUSEDETAIL_TEXTURE_NAME}, vPositionW.xz / 0.6).a;
    dGlossiness = max(dGlossiness, glint * (1.0 - smoothstep(5.0, 30.0, tDistance)));
    // (bare ice: glossy, it reflects the sky)
    dGlossiness = mix(dGlossiness, 0.9, tIce);
    // (scraped piste: polished by the skis)
    dGlossiness = mix(dGlossiness, 0.62, tScrape * 0.6);
    dGlossiness = mix(dGlossiness, 0.12, tRock);
    // (a crystal: a tiny mirror)
    dGlossiness = mix(dGlossiness, 0.95, tGlint) + 0.0000001;
}

`;

// The light from the sky, on snow: in the shade, snow isn't lit by the
// deep blue sky alone but also by all the bright snow round it, so its
// shade is a soft blue-grey, not a saturated blue (and in the sun the
// sky light doesn't tint it blue either)
const SKY_LIGHT = `
#if LIT_AMBIENT_SOURCE == ENVALATLAS
    #include "envAtlasPS"
    #ifndef ENV_ATLAS
    #define ENV_ATLAS
        uniform sampler2D {LIT_ENV_ATLAS};
    #endif
#endif
uniform vec3 nightFill;         // at night: the snow's glow on bare rock (daylight.ts)
uniform vec3 snowBounce;        // by day: the light off the snow (engine.ts, daylight.ts)
void addAmbient(vec3 worldNormal) {
    dDiffuseLight += nightFill * tRock;
    // (a steep face sees little sky, but it does see the slopes across from
    // it: in the shade it's blue, never black)
    dDiffuseLight += snowBounce * (1.5 * (0.5 - 0.5 * worldNormal.y) + 0.05) * (1.0 + 1.6 * tRock) * vec3(0.8, 0.9, 1.0);
    #if LIT_AMBIENT_SOURCE == ENVALATLAS
        vec3 dir = normalize(cubeMapRotate(worldNormal) * vec3(-1.0, 1.0, 1.0));
        vec2 uv = mapUv(toSphericalUv(dir), vec4(128.0, 256.0 + 128.0, 64.0, 32.0) / atlasSize);
        vec3 sky = {ambientDecode}(texture2D({LIT_ENV_ATLAS}, uv));
        // (the light bounced off the snow round about: as bright, but white)
        float level = dot(sky, vec3(0.2126, 0.7152, 0.0722));
        vec3 bounced = mix(vec3(level), sky, 0.55) * 1.08;
        dDiffuseLight += processEnvironment(mix(sky, bounced, 1.0 - tRock * 0.6));
    #endif
    #if LIT_AMBIENT_SOURCE == CONSTANT
        dDiffuseLight += light_globalAmbient;
    #endif
}
`;

// Light from the sky is blocked in hollows and gullies (terrainLight.ts,
// kept in the macro normal map's alpha)
const AO = `
void getAO() {
    dAo = texture2D(macroNormalMap, (vPositionW.xz - macroArea.xy) * macroArea.zw).a;
}
`;

// The ambient occlusion: the mountain's own (getAO above) times the
// screen-space one (postEffects.ts). On a mogul run the screen-space one
// reads every trough as a sharp crease and draws jagged dark streaks in
// them, so there mostly only the mountain's own counts
const AO_DIFFUSE = `
void occludeDiffuse(float ao) {
    float screen = clamp(ao / max(dAo, 0.001), 0.0, 1.0);
    // (however deep a place is, some light comes in off the snow)
    dDiffuseLight *= mix(0.42, 1.0, dAo) * mix(screen, 1.0, tMogul * 0.85);
}
`;

// The sun is blocked by the mountains (terrainLight.ts, kept in the macro
// rock map's alpha). This
// replaces the sun's brightness on a surface ("Lambert": brighter the
// more it faces the sun), multiplied by whether the sun is seen at all.
// (the lighting code comes after getAlbedo's, so it can use its uniforms)
const SUN = `
float getLightDiffuse(vec3 worldNormal, vec3 viewDir, vec3 lightDirNorm) {
    float seen = texture2D(macroRockMap, (vPositionW.xz - macroArea.xy) * macroArea.zw).a;
    return max(dot(worldNormal, -lightDirNorm), 0.0) * seen;
}
`;

// With the time of day (sunShadows.ts): the sunlight's own map, two
// keyframes (red, green) blended as the sun moves; at night (moonlight)
// the strength is 0 and the far mountains' shadows don't count
const MOVING_SUN = `
uniform sampler2D sunShadowMap;
uniform vec4 sunShadowArea;
uniform float sunShadowBlend;
uniform float sunShadowStrength;
float getLightDiffuse(vec3 worldNormal, vec3 viewDir, vec3 lightDirNorm) {
    vec2 keys = texture2D(sunShadowMap, (vPositionW.xz - sunShadowArea.xy) * sunShadowArea.zw).rg;
    float seen = mix(1.0, mix(keys.r, keys.g, sunShadowBlend), sunShadowStrength);
    return max(dot(worldNormal, -lightDirNorm), 0.0) * seen;
}
`;

let windSnow: pc.Texture | undefined;     // (made once, shared)

// `macroStrength` 1 = use the macro maps fully (the resort's terrain),
// 0 = only their light (the backdrop: rock from the vertex colour)
export function createTerrainMaterial(macro: MacroMaps, rock: RockTextures, macroStrength = 1): pc.StandardMaterial {
    const material = new pc.StandardMaterial();
    material.useMetalness = true;
    material.metalness = 0;
    material.diffuse = new pc.Color(1, 1, 1);
    material.diffuseVertexColor = true;

    // Groomed corduroy (UV set 1)
    material.diffuseMap = snowMaterial.diffuseMap;
    material.diffuseMapUv = 1;
    material.normalMap = snowMaterial.normalMap;
    material.normalMapUv = 1;
    material.bumpiness = 0.55;

    // Powder (UV set 0) in the "detail" slots
    material.diffuseDetailMap = powderColorSparkle;     // (the sparkle in its alpha: see GLOSS)
    material.diffuseDetailMapUv = 0;
    material.normalDetailMap = windSnow ??= createWindSnowNormalMap();
    material.normalDetailMapUv = 0;
    material.normalDetailMapBumpiness = 0.8;

    // Matte snow with sparkles (the sparkle is in the powder colour's
    // alpha: one texture slot fewer, see GLOSS)
    material.gloss = 1;

    const chunks = material.getShaderChunks(pc.SHADERLANGUAGE_GLSL);
    chunks.set('diffusePS', ALBEDO);
    chunks.set('normalMapPS', NORMAL);
    chunks.set('aoPS', AO);
    chunks.set('aoDiffuseOccPS', AO_DIFFUSE);
    chunks.set('glossPS', GLOSS);
    chunks.set('ambientPS', SKY_LIGHT);
    chunks.set('lightDiffuseLambertPS', macro.sun ? MOVING_SUN : SUN);
    if (macro.sun) {
        material.setParameter('sunShadowMap', macro.sun.texture);
        material.setParameter('sunShadowArea', macro.sun.place);
    }
    // (switches the "ao" step on; our version of it ignores the colour)
    material.aoVertexColor = true;
    material.aoVertexColorChannel = 'r';
    // (written for the current shader chunk format)
    material.shaderChunksVersion = '2.8';

    material.setParameter('rockColorMap', rock.color);
    material.setParameter('rockNormalMap', rock.normal);

    material.setParameter('macroNormalMap', macro.normal);
    material.setParameter('macroRockMap', macro.rock);
    material.setParameter('macroArea', macro.area);
    material.setParameter('macroStrength', macroStrength);
    material.update();
    return material;
}

// --------------------------------------------------
// MOUNTAIN LIGHT FOR OTHER THINGS (trees)
// Things standing on the mountain share its shadows: a tree in a valley
// the sun can't reach shouldn't be sunlit. Far away, a forest is mostly
// its dark, shaded inside: far trees get darker and show less snow.
// --------------------------------------------------

const OBJECT_SUN = `
uniform sampler2D mountainSunMap;
uniform vec4 mountainSunArea;
float getLightDiffuse(vec3 worldNormal, vec3 viewDir, vec3 lightDirNorm) {
    float seen = texture2D(mountainSunMap, (vPositionW.xz - mountainSunArea.xy) * mountainSunArea.zw).a;
    return max(dot(worldNormal, -lightDirNorm), 0.0) * seen;
}
`;

const FAR_FOLIAGE = `
uniform vec3 material_diffuse;
void getAlbedo() {
    vec3 color = {STD_DIFFUSE_TEXTURE_DECODE}(texture2DBias({STD_DIFFUSE_TEXTURE_NAME}, {STD_DIFFUSE_TEXTURE_UV}, {STD_TEXTURE_BIAS})).{STD_DIFFUSE_TEXTURE_CHANNEL};
    color *= saturate(vVertexColor.rgb);
    float far = smoothstep(100.0, 1400.0, distance(vPositionW, view_position));
    float snowy = smoothstep(0.25, 0.6, dot(color, vec3(0.333)));
    color = mix(color, vec3(0.03, 0.045, 0.035), far * snowy * 0.75);
    dAlbedo = material_diffuse.rgb * color * mix(1.0, 0.6, far);
}
`;

// Far away, the picture of a tree is shrunk and its see-through edges
// blur: so much of it becomes "half see-through" that most of the tree
// would vanish. Making it more solid with distance keeps whole trees.
const FAR_OPACITY = `
uniform float material_opacity;
uniform float material_alphaDitherScale;
void getOpacity() {
    dAlpha = material_opacity;
    // (only where the picture is in use: some passes, like the depth
    // pre-pass, build this without it, and reading it there broke the shader)
    #ifdef STD_OPACITY_TEXTURE
    dAlpha *= texture2DBias({STD_OPACITY_TEXTURE_NAME}, {STD_OPACITY_TEXTURE_UV}, {STD_TEXTURE_BIAS}).{STD_OPACITY_TEXTURE_CHANNEL};
    #endif
    dAlpha = clamp(dAlpha * mix(1.0, 2.8, smoothstep(60.0, 900.0, distance(vPositionW, view_position))), 0.0, 1.0);
}
`;

export function applyMountainLight(material: pc.StandardMaterial, macro: MacroMaps, farFoliage = false) {
    const chunks = material.getShaderChunks(pc.SHADERLANGUAGE_GLSL);
    chunks.set('lightDiffuseLambertPS', macro.sun ? MOVING_SUN : OBJECT_SUN);
    if (macro.sun) {
        material.setParameter('sunShadowMap', macro.sun.texture);
        material.setParameter('sunShadowArea', macro.sun.place);
    }
    if (farFoliage) {
        chunks.set('diffusePS', FAR_FOLIAGE);
        chunks.set('opacityPS', FAR_OPACITY);
    }
    material.shaderChunksVersion = '2.8';
    material.setParameter('mountainSunMap', macro.rock);
    material.setParameter('mountainSunArea', macro.area);
    material.update();
}

// --------------------------------------------------
// AVALANCHE DEBRIS (resort/avalancheDebris.ts)
// The mountain's own snow, so it is exactly the same where the debris
// thins out, with three things on top:
//   - vertex red (less = more): the bed the slab slid on, a touch greyer
//   - texture coordinates 1, x: how broken up it is: lumps of all
//     sizes packed together, darker and bluer in the gaps
//   - y: how deep it lies: no rock shows through
// --------------------------------------------------

const DEBRIS_SHARED = `
vec3 tDebris;           // broken up, deep, the bed (each 0..1)
vec3 tLumps;            // the lumps: their slope along world x and z, and the gaps between them

// Lumps packed together, each a rounded top of its own height leaning its
// own way, running into the next in a soft hollow
vec3 debrisLumps(vec2 p) {
    vec2 cell = floor(p), f = fract(p), slope = vec2(0.0);
    float d1 = 9.0, d2 = 9.0, sum = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j)), c = cell + g;
        float h1 = glintHash(c), h2 = glintHash(c + 57.3);
        vec2 r = g + vec2(h1, h2) - f;
        // (some lumps bigger than others: they push the small ones aside)
        float d = dot(r, r) - 0.22 * fract(h1 * 17.0 + h2 * 5.0);
        float w = exp(-11.0 * d);
        slope += w * (r * 1.7 + vec2(fract(h2 * 31.0), fract(h1 * 43.0)) * 0.7 - 0.35);
        sum += w;
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    float gap = 1.0 - smoothstep(0.0, 0.34, d2 - d1);
    return vec3(slope / sum, gap * gap);
}
void debrisSurface() {
    tLumps = vec3(0.0);
    if (tDebris.x < 0.004) return;
    vec2 p = vPositionW.xz;
    float pixel = max(length(tDx), length(tDy));
    // (each size only where a lump is a few pixels wide)
    float big = 1.0 - smoothstep(0.25, 0.8, pixel), mid = 1.0 - smoothstep(0.09, 0.3, pixel), small = 1.0 - smoothstep(0.03, 0.1, pixel);
    // (some places are blocky, others ground down fine; and nothing lies in rows)
    float blocky = smoothstep(0.25, 0.75, lakeNoise(p / 5.3));
    vec2 q = p + (vec2(lakeNoise(p / 1.3), lakeNoise(p / 1.3 + 41.0)) - 0.5) * 0.35;
    if (big > 0.0) tLumps += debrisLumps(q / 1.5) * vec3(0.4, 0.4, 0.45) * big * blocky;
    if (mid > 0.0) tLumps += debrisLumps(vec2(p.x * 0.8 + p.y * 0.6, p.y * 0.8 - p.x * 0.6) / 0.55 + 9.1) * vec3(0.36, 0.36, 0.4) * mid * (0.4 + 0.6 * blocky);
    if (small > 0.0) tLumps += debrisLumps(p.yx / 0.19 + 4.7) * vec3(0.24, 0.24, 0.25) * small;
    tLumps *= tDebris.x;
}
`;

function swap(source: string, from: string, to: string): string {
    if (!source.includes(from)) throw new Error(`the snow shader changed: "${from.slice(0, 60)}" is gone`);
    return source.replace(from, () => to);
}

export function createDebrisMaterial(macro: MacroMaps, rock: RockTextures): pc.StandardMaterial {
    const material = createTerrainMaterial(macro, rock);
    let albedo = swap(ALBEDO, 'void getAlbedo() {', `${DEBRIS_SHARED}
void getAlbedo() {
    tDebris = vec3({STD_DIFFUSE_TEXTURE_UV}, 1.0 - vVertexColor.r);`);
    albedo = swap(albedo, 'tMogul = macroStrength > 0.5 ? 1.0 - vVertexColor.r : 0.0;', 'tMogul = 0.0;');
    albedo = swap(albedo, '    vec4 rockNear = vec4(0.5);', `    rockAmount *= 1.0 - tDebris.y;
    debrisSurface();
    // the bed: older, harder snow, greyer in patches
    snow *= mix(vec3(1.0), vec3(0.88, 0.905, 0.945), tDebris.z * (0.55 + 0.45 * rockFar.a) * (1.0 - tDebris.x));
    // the debris: shaded in its gaps (further off, on average a little grey)
    float gaps = clamp(tLumps.z, 0.0, 1.0);
    snow *= mix(vec3(1.0), vec3(0.93, 0.945, 0.965), tDebris.x) * mix(vec3(1.0), vec3(0.62, 0.7, 0.82), gaps * 0.6);
    tGlint *= 1.0 - 0.8 * tDebris.x;
    vec4 rockNear = vec4(0.5);`);
    let normal = swap(NORMAL, '* macroStrength * (1.0 - 0.6 * tSteep);', '* macroStrength * (1.0 - 0.6 * tSteep) * (1.0 - tDebris.y);');
    normal = swap(normal, 'snowN = normalize(mix(snowN, base, tIce));', `snowN = normalize(mix(snowN, base, max(tIce, tDebris.z * 0.5 * (1.0 - tDebris.x))));
    snowN = normalize(snowN - vec3(tLumps.x, 0.0, tLumps.y));`);
    const chunks = material.getShaderChunks(pc.SHADERLANGUAGE_GLSL);
    chunks.set('diffusePS', albedo);
    chunks.set('normalMapPS', normal);
    // (drawn just in front of the snow it lies on: only just, or the
    // screen-space shading takes its edge for a step)
    material.depthBias = -2;
    material.slopeDepthBias = -1;
    material.update();
    return material;
}
